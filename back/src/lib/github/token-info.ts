/**
 * What a GitHub token is and what it can do, read from the response headers of
 * `GET /user`: who it belongs to, its scopes (classic tokens only) and when it
 * expires. Shared by the setup wizard and Settings.
 */

/**
 * Scopes a classic token needs: `repo` to read and act on repositories,
 * `read:org` to list organizations whose membership is private, `workflow` to
 * add the coverage report workflow to a repo. Mirrors front/src/lib/github-token.ts.
 */
export const REQUIRED_SCOPES = ['repo', 'read:org', 'workflow'] as const;

/** Without this one nothing works; the others only limit what the app can do. */
export const ESSENTIAL_SCOPE = 'repo';

export type TokenKind = 'classic' | 'fine-grained' | 'other';

export interface TokenInfo {
  login: string;
  kind: TokenKind;
  /** Granted scopes; null when GitHub does not report them (fine-grained tokens). */
  scopes: string[] | null;
  /** Required scopes the token lacks; empty when unknown. */
  missingScopes: string[];
  /** ISO date the token stops working, or null when it never expires. */
  expiresAt: string | null;
}

export class GithubTokenError extends Error {}

function tokenKind(token: string, scopesHeader: string | null): TokenKind {
  if (token.startsWith('github_pat_')) return 'fine-grained';
  if (token.startsWith('ghp_') || scopesHeader !== null) return 'classic';
  return 'other';
}

/** `write:org` and `admin:org` include `read:org`; `repo` has no broader scope. */
function grants(scopes: string[], needed: string): boolean {
  if (scopes.includes(needed)) return true;
  return needed === 'read:org' && (scopes.includes('write:org') || scopes.includes('admin:org'));
}

/**
 * GitHub sends `2027-03-12 10:00:00 UTC` (or with an offset). Returns ISO, or
 * null when the header is absent or unreadable.
 */
export function parseExpiration(header: string | null): string | null {
  if (!header) return null;
  const date = new Date(header.trim().replace(' UTC', 'Z').replace(' ', 'T').replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function describeToken(token: string, login: string, headers: Headers): TokenInfo {
  const scopesHeader = headers.get('x-oauth-scopes');
  const kind = tokenKind(token, scopesHeader);
  const scopes = scopesHeader === null
    ? null
    : scopesHeader.split(',').map((scope) => scope.trim()).filter(Boolean);
  return {
    login,
    kind,
    scopes,
    missingScopes: scopes ? REQUIRED_SCOPES.filter((needed) => !grants(scopes, needed)) : [],
    expiresAt: parseExpiration(headers.get('github-authentication-token-expiration')),
  };
}

/**
 * Asks GitHub who a token belongs to and what it may do. Throws a
 * GithubTokenError when the token cannot be used at all, including a classic
 * token without the `repo` scope.
 */
export async function inspectGithubToken(token: string): Promise<TokenInfo> {
  const res = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'github-control',
    },
  });
  if (!res.ok) {
    throw new GithubTokenError(res.status === 401 ? 'invalid or expired token' : `HTTP ${res.status}`);
  }
  const user = (await res.json()) as { login: string };
  const info = describeToken(token, user.login, res.headers);
  assertUsable(info);
  return info;
}

/** A classic token without `repo` can read nothing the app needs. */
export function assertUsable(info: TokenInfo): void {
  if (info.kind === 'classic' && info.missingScopes.includes(ESSENTIAL_SCOPE)) {
    throw new GithubTokenError(`the token lacks the "${ESSENTIAL_SCOPE}" scope`);
  }
}
