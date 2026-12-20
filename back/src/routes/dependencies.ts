import { Hono } from 'hono';
import { serviceContext, type HttpEnv } from '../http/context';
import { resolvePolicy } from '../domain/policy';
import { buildDependencyInventory, listUnusedDependencies, listVulnerabilities, locatePackage, simulateDependencyRemoval } from '../services/dependency.service';

export const dependenciesRoutes = new Hono<HttpEnv>();

// Cross-repo inventory: packages with who uses which version, plus declared runtimes.
dependenciesRoutes.get('/', async (c) => c.json(await buildDependencyInventory(serviceContext(c))));

// Where a package is across repos, transitive dependencies included: ?name=lodash
dependenciesRoutes.get('/locate', async (c) => {
  const name = (c.req.query('name') ?? '').trim();
  if (name.length < 2 || name.length > 200) return c.json({ error: 'name is required: the package to look for (2 characters or more)' }, 400);
  return c.json(await locatePackage(serviceContext(c), name));
});

// What would leave a repo's dependency tree without some of its direct dependencies: ?repo=acme/api&package=express&package=lodash
// A name may say its ecosystem, for a repo with the same name in two: package=pypi:redis
dependenciesRoutes.get('/removal', async (c) => {
  const repo = (c.req.query('repo') ?? '').trim();
  const names = (c.req.queries('package') ?? []).map((name) => name.trim()).filter(Boolean);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return c.json({ error: 'repo is required: the repository as owner/name' }, 400);
  if (names.length === 0 || names.length > 50 || names.some((name) => name.length > 200)) {
    return c.json({ error: 'package is required: the dependencies to remove, one `package` parameter each (50 at most)' }, 400);
  }
  return c.json(await simulateDependencyRemoval(serviceContext(c), repo, names));
});

// Per repo, what it declares and imports nowhere, with what removing all of it would take off its tree.
dependenciesRoutes.get('/unused', async (c) => c.json(await listUnusedDependencies(serviceContext(c))));

// Known vulnerabilities of the pinned versions, across repos. `enabled` says whether the policy asks for the lookup.
dependenciesRoutes.get('/vulnerabilities', async (c) => {
  const ctx = serviceContext(c);
  return c.json({ enabled: resolvePolicy(ctx.config).signals.vulnerabilities, ...(await listVulnerabilities(ctx)) });
});
