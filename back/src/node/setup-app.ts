/**
 * First-run setup API. Served by the Node server only while the instance is
 * not configured; once the wizard succeeds the main app takes over.
 *
 * An unconfigured instance is claimable by whoever reaches it first, so every
 * write requires the one-time setup code printed in the server log.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { constantTimeEqual, hashPassword, randomSecret } from '../lib/password';
import { AttemptLimiter } from '../lib/rate-limit';
import { CLIENT_IP_HEADER } from '../routes/auth';
import type { ConfigValues } from './config-store';
import type { RepoOwner } from '../lib/github/repos';
import { inspectGithubToken, type TokenInfo } from '../lib/github/token-info';

export { inspectGithubToken as verifyGithubToken };

export interface SetupDeps {
  /** One-time code the operator reads from the server log. */
  setupCode: string;
  /** Settings the environment already provides; the wizard does not ask for these. */
  provided: ConfigValues;
  /** Describes a token (login, scopes, expiry), or throws when it is not usable. */
  verifyGithubToken: (token: string) => Promise<TokenInfo>;
  /** The accounts a token can see repos of. `viewer` is the token's own login. */
  listGithubOwners: (token: string, viewer: string) => Promise<RepoOwner[]>;
  /** Whether this Node version can open SQLite databases. */
  sqliteAvailable: boolean;
  /** Persists the new settings and switches the server out of setup mode. */
  complete: (values: ConfigValues) => void;
}

const SQLITE_OPTION = {
  id: 'sqlite', label: 'SQLite database',
  description: 'A single database file. Recommended: fast and safe as your history grows.',
} as const;

const FILE_OPTIONS = [
  { id: 'json', label: 'JSON files', description: 'One readable .json file per collection. No database needed.' },
  { id: 'csv', label: 'CSV files', description: 'One .csv file per collection, easy to open in a spreadsheet.' },
] as const;

const OwnersSchema = z.object({ setupCode: z.string().min(1), token: z.string().min(1).max(500) });

const SetupSchema = z.object({
  setupCode: z.string().min(1),
  storage: z.object({ driver: z.enum(['sqlite', 'json', 'csv']) }).optional(),
  github: z.object({
    token: z.string().min(1),
    orgs: z.array(z.string().regex(/^[A-Za-z0-9-]+$/, 'Invalid organization name')).max(50).default([]),
    excludedOwners: z.array(z.string().regex(/^[A-Za-z0-9-]+$/, 'Invalid account name')).max(200).default([]),
  }).optional(),
  admin: z.object({
    username: z.string().min(1).max(100),
    password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  }).optional(),
});

/** Which wizard field an error belongs to, so the UI can point at it. */
type SetupField = 'setupCode' | 'storage' | 'token' | 'username' | 'password';

const FIELD_BY_PATH: Record<string, SetupField> = {
  setupCode: 'setupCode', storage: 'storage', github: 'token', admin: 'username',
};

/** The first validation problem, worded for a person and tied to its field. */
function firstIssue(error: z.ZodError): { error: string; field?: SetupField } {
  const issue = error.issues[0];
  if (!issue) return { error: 'Some answers are missing' };
  const [section, key] = issue.path.map(String);
  const field = section === 'admin' && key === 'password' ? 'password' : FIELD_BY_PATH[section];
  const generic = issue.code === 'invalid_type' || issue.message.startsWith('String must');
  const messages: Partial<Record<SetupField, string>> = {
    setupCode: 'Enter the setup code from the server log',
    token: 'Enter a GitHub token',
    username: 'Choose a username (up to 100 characters)',
    password: 'Use a password of 8 to 200 characters',
  };
  return { error: (generic && field && messages[field]) || issue.message, field };
}

/** Wrong setup codes per client: 10 in 15 minutes, then it has to wait. */
const CODE_FAILURES = 10;
/** Token checks per client (each one calls GitHub): 30 in 15 minutes. */
const TOKEN_CHECKS = 30;
const WINDOW_MS = 15 * 60_000;

export function createSetupApp(deps: SetupDeps) {
  const app = new Hono();
  const { provided } = deps;
  const codeLimiter = new AttemptLimiter(CODE_FAILURES, WINDOW_MS);
  const tokenLimiter = new AttemptLimiter(TOKEN_CHECKS, WINDOW_MS);

  const clientOf = (c: { req: { header: (name: string) => string | undefined } }) =>
    c.req.header(CLIENT_IP_HEADER) || 'unknown';

  const tooMany = (c: any, seconds: number, what: string) => {
    c.header('Retry-After', String(seconds));
    const minutes = Math.ceil(seconds / 60);
    return c.json({ error: `Too many ${what}. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` }, 429);
  };

  /** Checks the setup code, counting the misses per client. Returns a response when it fails. */
  const rejectCode = (c: any, code: string) => {
    const client = clientOf(c);
    const wait = codeLimiter.retryAfterSeconds(client);
    if (wait > 0) return tooMany(c, wait, 'wrong setup codes');
    if (constantTimeEqual(code, deps.setupCode)) return null;
    codeLimiter.recordFailure(client);
    return c.json({
      error: 'That is not the current setup code. Check the server log: a restart prints a new one.',
      field: 'setupCode',
    }, 403);
  };

  const describeTokenFor = (info: TokenInfo) => ({
    kind: info.kind, scopes: info.scopes, missingScopes: info.missingScopes, expiresAt: info.expiresAt,
  });
  const storageOptions = deps.sqliteAvailable ? [SQLITE_OPTION, ...FILE_OPTIONS] : [...FILE_OPTIONS];

  /** What the wizard still has to ask for. */
  const needs = {
    storage: !provided.STORAGE_DRIVER && !provided.DATABASE_URL,
    github: !provided.GITHUB_TOKEN,
    admin: provided.DISABLE_AUTH !== 'true'
      && !(provided.AUTH_USERNAME && (provided.AUTH_PASSWORD || provided.AUTH_PASSWORD_HASH)),
  };

  // Liveness for orchestrators: the process is up, just not configured yet.
  app.get('/api/health', (c) => c.json({ status: 'ok', setupRequired: true, timestamp: new Date().toISOString() }));

  app.get('/api/setup/status', (c) => c.json({ configured: false, needs, storageOptions }));

  /** Lets the wizard confirm the code before asking for anything else. */
  app.post('/api/setup/verify-code', async (c) => {
    const body = await c.req.json<any>().catch(() => null);
    const code = typeof body?.setupCode === 'string' ? body.setupCode.trim() : '';
    if (!code) return c.json({ error: 'Enter the setup code from the server log', field: 'setupCode' }, 400);
    return rejectCode(c, code) ?? c.json({ ok: true });
  });

  /**
   * The accounts a token can see repos of, so the wizard can offer which ones
   * to sync. Needs the setup code like every other write: it makes this server
   * call GitHub on the caller's behalf.
   */
  app.post('/api/setup/github/owners', async (c) => {
    const parsed = OwnersSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Enter the setup code and the token first', field: 'token' }, 400);
    const codeRejected = rejectCode(c, parsed.data.setupCode);
    if (codeRejected) return codeRejected;

    const client = clientOf(c);
    const wait = tokenLimiter.retryAfterSeconds(client);
    if (wait > 0) return tooMany(c, wait, 'token checks');
    tokenLimiter.recordFailure(client); // every check counts: each one calls GitHub

    let info: TokenInfo;
    try {
      info = await deps.verifyGithubToken(parsed.data.token);
    } catch (error: any) {
      return c.json({ error: `GitHub rejected the token: ${error.message}`, field: 'token' }, 400);
    }
    try {
      const owners = await deps.listGithubOwners(parsed.data.token, info.login);
      return c.json({ login: info.login, owners, token: describeTokenFor(info) });
    } catch (error: any) {
      return c.json({ error: `Could not list the repositories: ${error.message}`, field: 'token' }, 502);
    }
  });

  app.post('/api/setup', async (c) => {
    const parsed = SetupSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ ...firstIssue(parsed.error), details: parsed.error.flatten() }, 400);
    }
    const { setupCode, storage, github, admin } = parsed.data;

    const codeRejected = rejectCode(c, setupCode);
    if (codeRejected) return codeRejected;

    const absent = (Object.keys(needs) as (keyof typeof needs)[])
      .filter((section) => needs[section] && !parsed.data[section]);
    if (absent.length > 0) {
      return c.json({ error: `Missing setup sections: ${absent.join(', ')}` }, 400);
    }

    const values: ConfigValues = {};
    let githubLogin: string | null = null;

    if (needs.github && github) {
      try {
        githubLogin = (await deps.verifyGithubToken(github.token)).login;
      } catch (error: any) {
        return c.json({ error: `GitHub rejected the token: ${error.message}`, field: 'token' }, 400);
      }
      values.GITHUB_TOKEN = github.token;
      if (github.orgs.length > 0) values.GITHUB_ORGS = github.orgs.join(',');
      if (github.excludedOwners.length > 0) values.GITHUB_EXCLUDED_OWNERS = github.excludedOwners.join(',');
    }
    if (needs.storage && storage) {
      if (!storageOptions.some((option) => option.id === storage.driver)) {
        return c.json({ error: `Storage "${storage.driver}" is not available on this server`, field: 'storage' }, 400);
      }
      values.STORAGE_DRIVER = storage.driver;
    }
    if (needs.admin && admin) {
      values.AUTH_USERNAME = admin.username;
      values.AUTH_PASSWORD_HASH = await hashPassword(admin.password);
    }
    if (!provided.JWT_SECRET) values.JWT_SECRET = randomSecret();
    if (!provided.API_KEY) values.API_KEY = randomSecret();

    deps.complete(values);
    return c.json({ ok: true, githubLogin });
  });

  app.all('/api/*', (c) => c.json({ error: 'Setup required', setupRequired: true }, 503));

  return app;
}
