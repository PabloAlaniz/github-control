import { z } from 'zod';

export const GrowthQuerySchema = z.object({
  days: z.number().int().min(1).max(730).default(30),
  repos: z.array(z.string().min(1).max(200)).max(10_000).optional(),
});
