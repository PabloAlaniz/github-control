import type { SignalCollector } from './types';
import { readManifests } from './dependencies';
import { findLockfiles, isRequirementsFile, lockedKey, parseLockfile, type LockedPackage } from './lockfiles';
import { buildGraph, directImpacts } from './lockgraph';

/** Packages kept per repo. Beyond it the list is cut and marked as truncated. */
const MAX_PACKAGES = 5000;

/**
 * Every package the repo's lockfiles pin, direct and transitive, at its
 * resolved version. `items` holds the list as compact `[ecosystem, name,
 * version]` rows: there can be thousands per repo. `graph` holds the tree
 * they form, where the lockfiles record it: what each package requires, the
 * ones the project asks for itself, and what each of those brings along
 * (`impact`). Like `items`, it stays out of listings.
 */
export const collectLockfile: SignalCollector = async (ctx) => {
  const lockfiles = findLockfiles(await ctx.tree());
  const packages = new Map<string, LockedPackage>();
  const read: string[] = [];

  for (const path of lockfiles) {
    const text = await ctx.readFile(path);
    if (text === null) continue;
    const pinned = parseLockfile(path, text);
    // A requirements file that pins nothing is a manifest, not a lockfile.
    if (pinned.length > 0 || !isRequirementsFile(path)) read.push(path);
    for (const pkg of pinned) packages.set(lockedKey(pkg), merge(packages.get(lockedKey(pkg)), pkg));
  }

  const all = [...packages.values()];
  const ecosystems: Record<string, number> = {};
  for (const pkg of all) ecosystems[pkg.ecosystem] = (ecosystems[pkg.ecosystem] ?? 0) + 1;

  // The tree is worked out over every package, then cut like the list: positions past the cut are dropped.
  const kept = all.slice(0, MAX_PACKAGES);
  const graph = all.length > 0 ? buildGraph(all, (await readManifests(ctx)).items) : null;
  return {
    lockfiles: read,
    total: all.length,
    ecosystems,
    truncated: all.length > MAX_PACKAGES,
    items: kept.map((pkg) => [pkg.ecosystem, pkg.name, pkg.version]),
    graph: graph && {
      ecosystems: graph.ecosystems,
      roots: graph.roots.filter((index) => index < kept.length),
      requires: graph.requires.slice(0, kept.length).map((required) => required.filter((index) => index < kept.length)),
      impact: directImpacts(all, graph),
    },
  };
};

/** A package two lockfiles pin: it requires what either says, and is asked for when either says so. */
function merge(known: LockedPackage | undefined, pkg: LockedPackage): LockedPackage {
  if (!known) return pkg;
  return {
    ...known,
    ...(known.requires || pkg.requires ? { requires: [...(known.requires ?? []), ...(pkg.requires ?? [])] } : {}),
    ...(known.direct !== undefined || pkg.direct !== undefined ? { direct: known.direct === true || pkg.direct === true } : {}),
  };
}
