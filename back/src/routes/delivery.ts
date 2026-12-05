import { Hono, type Context } from 'hono';
import { serviceContext, type HttpEnv } from '../http/context';
import { parseJson } from '../http/parse-json';
import { buildDelivery } from '../services/delivery.service';
import { GrowthQuerySchema } from '../schemas/growth';

export const deliveryRoutes = new Hono<HttpEnv>();

const DEFAULT_DAYS = 30;
const MAX_DAYS = 730;

function daysParam(value: string | undefined): number {
  const days = Number.parseInt(value ?? '', 10);
  return Number.isInteger(days) && days >= 1 ? Math.min(days, MAX_DAYS) : DEFAULT_DAYS;
}

async function report(c: Context<HttpEnv>, days: number, repos?: string[]) {
  return c.json(await buildDelivery(serviceContext(c), { days, repos }));
}

// Delivery metrics across all repos over the last `days` days (and the period before, to compare).
deliveryRoutes.get('/', (c) => report(c, daysParam(c.req.query('days'))));

// Same, limited to a list of repos (the current filter); POST because the list can be long.
deliveryRoutes.post('/', async (c) => {
  const input = await parseJson(c, GrowthQuerySchema);
  if ('response' in input) return input.response;
  return report(c, input.data.days, input.data.repos);
});

// One repo.
deliveryRoutes.get('/repo/:owner/:repo', (c) => {
  const { owner, repo } = c.req.param();
  return report(c, daysParam(c.req.query('days')), [`${owner}/${repo}`]);
});
