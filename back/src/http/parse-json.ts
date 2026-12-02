import type { Context } from 'hono';
import type { z } from 'zod';
import type { HttpEnv } from './context';

/** Parses a JSON body with a schema, or answers 400. */
export async function parseJson<T extends z.ZodTypeAny>(c: Context<HttpEnv>, schema: T): Promise<{ data: z.infer<T> } | { response: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { response: c.json({ error: 'Invalid JSON body' }, 400) };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return { response: c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400) };
  return { data: parsed.data };
}
