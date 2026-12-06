import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { serviceContext, type HttpEnv } from '../http/context';
import { ACTIONS } from '../domain/activity';
import {
  applyRemediation, listRemediableChecks, planRemediation, RemediationError,
} from '../services/remediation.service';

export const remediationRoutes = new Hono<HttpEnv>();

const REPO = z.string().regex(/^(?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+$/, 'repo must be owner/name');
const CHECK = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, 'check must be a check id');

const PlanSchema = z.object({ check: CHECK, repos: z.array(REPO).max(500).optional() });
const ApplySchema = z.object({ check: CHECK, repos: z.array(REPO).min(1).max(50) });

async function readBody<T>(c: Context<HttpEnv>, schema: z.ZodType<T>): Promise<{ data: T } | { error: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { error: c.json({ error: 'Invalid JSON body' }, 400) };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return { error: c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400) };
  return { data: parsed.data };
}

// The checks a pull request can fix (those with a template), with how many repos fail each.
remediationRoutes.get('/', async (c) => c.json({ checks: await listRemediableChecks(serviceContext(c)) }));

// Dry run: which repos lack the file, by the last sync, and what each would get. No GitHub calls.
remediationRoutes.post('/plan', async (c) => {
  const body = await readBody(c, PlanSchema);
  if ('error' in body) return body.error;
  try {
    return c.json(await planRemediation(serviceContext(c), body.data.check, body.data.repos));
  } catch (err) {
    if (err instanceof RemediationError) return c.json({ error: err.message }, 404);
    throw err;
  }
});

/**
 * Open a pull request adding the check's file in each repo. Every repo is
 * checked on GitHub again first (see applyRemediation); each pull request opened is logged.
 */
remediationRoutes.post('/apply', async (c) => {
  const body = await readBody(c, ApplySchema);
  if ('error' in body) return body.error;
  const { check, repos } = body.data;

  // Only repos the dashboard tracks: the token may reach others.
  const known = new Set((await c.var.storage.repos.listRepos()).map((row) => row.full_name));
  const unknown = repos.filter((repo) => !known.has(repo));
  if (unknown.length > 0) return c.json({ error: `Not an active repo here: ${[...new Set(unknown)].join(', ')}` }, 400);

  let results;
  try {
    results = await applyRemediation(serviceContext(c), check, [...new Set(repos)]);
  } catch (err) {
    if (err instanceof RemediationError) return c.json({ error: err.message }, 404);
    throw err;
  }

  for (const result of results.filter((r) => r.created)) {
    await c.var.storage.activity.logActivity({
      action: ACTIONS.REMEDIATION_PR,
      entityType: 'repo',
      entityId: result.repo,
      fieldChanged: 'pull_request',
      newValue: `#${result.number}`,
      actorType: c.req.header('X-Actor-Type') || 'human',
      actorName: c.req.header('X-Actor-Name') || 'user',
      metadata: { check, number: result.number, url: result.url },
    }).catch(() => undefined);
  }

  const created = results.filter((r) => r.created).length;
  return c.json({ created, skipped: results.length - created, results });
});
