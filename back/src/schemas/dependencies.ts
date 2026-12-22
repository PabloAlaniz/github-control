import { z } from 'zod';

const repos = z.array(z.string().min(1).max(200)).max(10_000).optional();

/** A dependency read limited to a list of repos (the current filter). */
export const DependencyScopeSchema = z.object({ repos });

export const LocatePackageSchema = z.object({
  name: z.string().trim().min(2).max(200),
  repos,
});
