import type { SignalCollector, SignalContext } from './types';
import { describeComposer } from './composer';
import { isRequirementsFile } from './lockfiles';
import { findManifests, isPinnedRequirements, parseManifest, pythonModulesAt, readRequirements, type Dependency, type ProvidedPackage, type RuntimeDecl } from './manifests';
import { dedupeRuntimes } from './runtimes';
import { findRuntimeFiles, parseRuntimeFile } from './runtime-files';

/**
 * Direct dependencies declared in the repo's manifests (npm, PyPI, Go, Cargo, Composer…)
 * and runtime versions. `items` holds the full list; the rest is the summary
 * that travels in `/api/repos`. `provides` names the Python packages the repo
 * publishes with the modules they are imported as, so the repos that depend
 * on them can be matched with their imports.
 */
export const collectDependencies: SignalCollector = async (ctx) => {
  const { manifests, items, runtimeDecls, provides } = await readManifests(ctx);

  const ecosystems: Record<string, number> = {};
  for (const item of items) ecosystems[item.ecosystem] = (ecosystems[item.ecosystem] ?? 0) + 1;

  return {
    manifests,
    total: items.length,
    ecosystems,
    runtimes: dedupeRuntimes(runtimeDecls),
    provides,
    items,
  };
};

const PYTHON_LOCKS = ['poetry.lock', 'uv.lock', 'pdm.lock', 'Pipfile.lock'];
const hasLockfileBeside = (tree: string[], path: string) => {
  const folder = path.slice(0, path.lastIndexOf('/') + 1);
  return PYTHON_LOCKS.some((lock) => tree.includes(`${folder}${lock}`));
};

/** What the repo's manifests declare. The files are read once per sync, whoever asks. */
export async function readManifests(ctx: SignalContext) {
  const tree = await ctx.tree();
  const exported = new Set<string>();
  const items: Dependency[] = [];
  const runtimeDecls: RuntimeDecl[] = [];
  const provides: ProvidedPackage[] = [];

  for (const path of findManifests(tree)) {
    const text = await ctx.readFile(path);
    if (text === null) continue;
    // A list of pins next to the lockfile it was written out of (`poetry export`, `uv export`) declares nothing itself.
    if (isRequirementsFile(path) && hasLockfileBeside(tree, path) && isPinnedRequirements(readRequirements(text))) { exported.add(path); continue; }
    const parsed = parseManifest(path, text);
    items.push(.../(^|\/)composer\.json$/.test(path)
      ? describeComposer(parsed.dependencies, text, await ctx.readFile(path.replace(/json$/, 'lock')))
      : parsed.dependencies);
    runtimeDecls.push(...parsed.runtimes);
    if (parsed.project) {
      const modules = pythonModulesAt(tree, path, parsed.project.name);
      if (modules.length > 0) provides.push({ ...parsed.project, modules });
    }
  }
  // Where the version that runs is chosen, when the repo says: a Dockerfile, the workflows, `.tool-versions`.
  for (const path of findRuntimeFiles(tree)) {
    const text = await ctx.readFile(path);
    if (text !== null) runtimeDecls.push(...parseRuntimeFile(path, text));
  }
  return { manifests: findManifests(tree).filter((path) => !exported.has(path)), items, runtimeDecls, provides };
}
