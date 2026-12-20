import type { SignalCollector, SignalContext } from './types';
import { findManifests, parseManifest, pythonModulesAt, type Dependency, type ProvidedPackage, type RuntimeDecl } from './manifests';
import { dedupeRuntimes } from './runtimes';
import { findRuntimeFiles, parseRuntimeFile } from './runtime-files';

/**
 * Direct dependencies declared in the repo's manifests (npm, PyPI, Go, Cargo)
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

/** What the repo's manifests declare. The files are read once per sync, whoever asks. */
export async function readManifests(ctx: SignalContext) {
  const tree = await ctx.tree();
  const manifests = findManifests(tree);
  const items: Dependency[] = [];
  const runtimeDecls: RuntimeDecl[] = [];
  const provides: ProvidedPackage[] = [];

  for (const path of manifests) {
    const text = await ctx.readFile(path);
    if (text === null) continue;
    const parsed = parseManifest(path, text);
    items.push(...parsed.dependencies);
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
  return { manifests, items, runtimeDecls, provides };
}
