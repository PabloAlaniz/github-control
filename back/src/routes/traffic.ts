import { Hono, type Context } from 'hono';
import { serviceContext, type HttpEnv } from '../http/context';
import { buildTrafficHistory, syncRepoTraffic } from '../services/traffic.service';
import { TrafficRateLimitError } from '../lib/github/traffic';
import { parseJson } from '../http/parse-json';
import { TrafficSummaryQuerySchema } from '../schemas/metrics';

export const trafficRoutes = new Hono<HttpEnv>();

const MAX_DAYS = 3650;

function daysParam(value: string | undefined, fallback: number): number {
  const days = Number.parseInt(value ?? '', 10);
  return Number.isInteger(days) && days >= 0 ? Math.min(days, MAX_DAYS) : fallback;
}

// Traffic across all repos: per-day totals and a ranking of repos.
async function summary(c: Context<HttpEnv>, days: number, only?: string[]) {
  const { traffic } = c.var.storage;
  const [daily, repos] = await Promise.all([traffic.getDailyTotals(days, only), traffic.getTotalsByRepo(days, only)]);
  const totals = { views: 0, views_unique: 0, clones: 0, clones_unique: 0 };
  for (const repo of repos) {
    totals.views += repo.views;
    totals.views_unique += repo.views_unique;
    totals.clones += repo.clones;
    totals.clones_unique += repo.clones_unique;
  }
  return c.json({ days, totals, daily, repos });
}

trafficRoutes.get('/summary', (c) => summary(c, daysParam(c.req.query('days'), 14)));

// Same, limited to a list of repos (the dashboard's current filter); POST because the list can be long.
trafficRoutes.post('/summary', async (c) => {
  const input = await parseJson(c, TrafficSummaryQuerySchema);
  if ('response' in input) return input.response;
  return summary(c, input.data.days, input.data.repos);
});

// Evolution over time: daily traffic, star history and stars/forks/watchers snapshots.
trafficRoutes.get('/history', async (c) => {
  const days = daysParam(c.req.query('days'), 90);
  return c.json(await buildTrafficHistory(serviceContext(c), days));
});

trafficRoutes.post('/history', async (c) => {
  const input = await parseJson(c, TrafficSummaryQuerySchema);
  if ('response' in input) return input.response;
  return c.json(await buildTrafficHistory(serviceContext(c), input.data.days, input.data.repos));
});

// Traffic of one repo: daily history plus the latest referrers and popular paths.
trafficRoutes.get('/repo/:owner/:repo', async (c) => {
  const { owner, repo } = c.req.param();
  const fullName = `${owner}/${repo}`;
  const days = daysParam(c.req.query('days'), 30);
  const { traffic } = c.var.storage;
  const [daily, referrers, paths] = await Promise.all([
    traffic.getDaily(fullName, days),
    traffic.getSources(fullName, 'referrer'),
    traffic.getSources(fullName, 'path'),
  ]);
  return c.json({ repo: fullName, days, daily, referrers, paths });
});

// Fetch the current traffic of one repo from GitHub and store it.
trafficRoutes.post('/repo/:owner/:repo/sync', async (c) => {
  const { owner, repo } = c.req.param();
  try {
    const synced = await syncRepoTraffic(serviceContext(c), owner, repo);
    if (!synced) {
      return c.json({ error: 'GitHub did not return traffic for this repo (the token needs push access to it)' }, 403);
    }
    return c.json({ success: true });
  } catch (error: any) {
    if (error instanceof TrafficRateLimitError) {
      return c.json({ error: 'GitHub is rate limiting the API right now. Try again later.' }, 429);
    }
    return c.json({ error: `Traffic sync failed: ${error.message}` }, 500);
  }
});
