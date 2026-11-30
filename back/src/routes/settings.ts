import { Hono } from 'hono';
import { z } from 'zod';
import type { HttpEnv } from '../http/context';
import { SettingsError } from '../application/ports/settings';
import { getViewerLogin, listOwners } from '../lib/github';
import { excludedOwners } from '../lib/github/repos';

export const settingsRoutes = new Hono<HttpEnv>();

const PatchSchema = z.object({
  githubToken: z.string().min(1).max(500),
  githubOrgs: z.array(z.string().regex(/^[A-Za-z0-9-]+$/, 'Invalid organization name')).max(50),
  githubExcludedOwners: z.array(z.string().regex(/^[A-Za-z0-9-]+$/, 'Invalid account name')).max(200),
  syncIntervalHours: z.number().int().min(0).max(24 * 30),
  publicBadges: z.boolean(),
  publicStatus: z.boolean(),
  // Long enough not to be guessable; empty turns webhooks off.
  webhookSecret: z.string().max(200).refine((value) => value === '' || value.length >= 20, 'The webhook secret must be at least 20 characters'),
  repoBaseline: z.record(z.string().max(60), z.boolean()),
  password: z.object({
    current: z.string().min(1),
    next: z.string().min(8, 'Password must be at least 8 characters').max(200),
  }),
}).partial().strict();

// What can be changed here. `editable: false` where configuration is fixed at deploy time.
settingsRoutes.get('/', (c) => {
  const store = c.env.settings;
  return c.json(store ? { editable: true, ...store.read() } : { editable: false });
});

settingsRoutes.patch('/', async (c) => {
  const store = c.env.settings;
  if (!store) {
    return c.json({ error: 'Settings are fixed by the deployment configuration on this server' }, 501);
  }

  const parsed = PatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: 'Invalid settings', details: parsed.error.flatten() }, 400);
  }

  try {
    return c.json({ editable: true, ...(await store.update(parsed.data)) });
  } catch (error) {
    if (error instanceof SettingsError) return c.json({ error: error.message }, 400);
    throw error;
  }
});

/**
 * The accounts the token can see repos of, and which of them are left out of
 * the sync. Asks GitHub, so the settings page loads it on its own.
 */
settingsRoutes.get('/github/owners', async (c) => {
  try {
    const viewer = await getViewerLogin(c.env);
    const excluded = excludedOwners(c.env);
    const isExcluded = (login: string) => excluded.some((owner) => owner.toLowerCase() === login.toLowerCase());
    const owners = (await listOwners(c.env, viewer)).map((owner) => ({ ...owner, excluded: isExcluded(owner.login) }));
    // An excluded account GitHub no longer lists stays visible, so it can be ticked again.
    const gone = excluded
      .filter((login) => !owners.some((owner) => owner.login.toLowerCase() === login.toLowerCase()))
      .map((login) => ({ login, type: 'Organization' as const, repos: 0, excluded: true }));
    return c.json({ viewer, owners: [...owners, ...gone] });
  } catch (error: any) {
    return c.json({ error: `Could not list the accounts: ${error.message}` }, 502);
  }
});
