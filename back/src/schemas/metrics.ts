import { z } from 'zod';

/** Limits a metrics or traffic query to these repos (full names); absent = every repo. */
const repos = z.array(z.string().min(1).max(200)).max(10_000).optional();
const days = z.coerce.number().int().min(0).max(3650);

export const AggregateQuerySchema = z.object({ days: days.default(30), repos });
export const CompareQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'from must be YYYY-MM-DD'),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'to must be YYYY-MM-DD'),
  repos,
});
export const TrafficSummaryQuerySchema = z.object({ days: days.default(14), repos });
