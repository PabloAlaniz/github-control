import { Hono, type Context } from 'hono';
import { serviceContext, type HttpEnv } from '../http/context';
import { parseJson } from '../http/parse-json';
import { resolvePolicy } from '../domain/policy';
import { DependencyScopeSchema, LocatePackageSchema } from '../schemas/dependencies';
import { buildDependencyInventory, listVulnerabilities, locatePackage } from '../services/dependency.service';

export const dependenciesRoutes = new Hono<HttpEnv>();

async function vulnerabilities(c: Context<HttpEnv>, repos?: string[]) {
  const ctx = serviceContext(c);
  return c.json({ enabled: resolvePolicy(ctx.config).signals.vulnerabilities, ...(await listVulnerabilities(ctx, repos)) });
}

// Cross-repo inventory: packages with who uses which version, plus declared runtimes.
dependenciesRoutes.get('/', async (c) => c.json(await buildDependencyInventory(serviceContext(c))));

// Same, limited to a list of repos (the current filter); POST because the list can be long.
dependenciesRoutes.post('/', async (c) => {
  const input = await parseJson(c, DependencyScopeSchema);
  if ('response' in input) return input.response;
  return c.json(await buildDependencyInventory(serviceContext(c), new Date(), input.data.repos));
});

// Where a package is across repos, transitive dependencies included: ?name=lodash
dependenciesRoutes.get('/locate', async (c) => {
  const name = (c.req.query('name') ?? '').trim();
  if (name.length < 2 || name.length > 200) return c.json({ error: 'name is required: the package to look for (2 characters or more)' }, 400);
  return c.json(await locatePackage(serviceContext(c), name));
});

// Same, within a list of repos.
dependenciesRoutes.post('/locate', async (c) => {
  const input = await parseJson(c, LocatePackageSchema);
  if ('response' in input) return input.response;
  return c.json(await locatePackage(serviceContext(c), input.data.name, input.data.repos));
});

// Known vulnerabilities of the pinned versions, across repos. `enabled` says whether the policy asks for the lookup.
dependenciesRoutes.get('/vulnerabilities', (c) => vulnerabilities(c));

// Same, within a list of repos.
dependenciesRoutes.post('/vulnerabilities', async (c) => {
  const input = await parseJson(c, DependencyScopeSchema);
  if ('response' in input) return input.response;
  return vulnerabilities(c, input.data.repos);
});
