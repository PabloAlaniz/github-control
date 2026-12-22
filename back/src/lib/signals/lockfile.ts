import type { SignalCollector } from './types';
import { readManifests } from './dependencies';
import type { Dependency } from './manifests';
import { findLockfiles, isRequirementsFile, lockedKey, parseLockfile, type LockedPackage } from './lockfiles';
import { askedFor, buildGraph, directImpacts } from './lockgraph';

/** Packages kept per repo. Beyond it the list is cut and marked as truncated. */
const MAX_PACKAGES = 5000;

/** Dependencies times packages past which what each dependency brings is not worked out. */
const MAX_WALK = 25_000_000;

/**
 * Every package the repo's lockfiles pin, direct and transitive, at its
 * resolved version. `items` holds the list as compact `[ecosystem, name,
 * version]` rows: there can be thousands per repo. `graph` holds the tree
 * they form, where the lockfiles record it: what each of the dependencies
 * the project asks for brings along (`impact`) and, to simulate a removal,
 * what each package requires and the ones the project asks for. Like
 * `items`, it stays out of listings.
 */
export const collectLockfile: SignalCollector = async (ctx) => {
  const lockfiles = findLockfiles(await ctx.tree());
  const packages = new Map<string, LockedPackage>();
  const read: string[] = [];
  let declared: Dependency[] | null = null;

  for (const path of lockfiles) {
    const text = await ctx.readFile(path);
    if (text === null) continue;
    let pinned = parseLockfile(path, text);
    // A requirements file that pins nothing is a manifest, not a lockfile.
    if (pinned.length > 0 || !isRequirementsFile(path)) read.push(path);
    if (pinned.some((pkg) => pkg.requires !== undefined && pkg.direct === undefined)) {
      // The lockfile records a tree without saying what the project asks for: the manifests it stands for do.
      declared ??= (await readManifests(ctx)).items;
      pinned = askedFor(pinned, declaredAt(declared, path));
    }
    for (const pkg of pinned) packages.set(lockedKey(pkg), merge(packages.get(lockedKey(pkg)), pkg));
  }

  const all = [...packages.values()];
  const ecosystems: Record<string, number> = {};
  for (const pkg of all) ecosystems[pkg.ecosystem] = (ecosystems[pkg.ecosystem] ?? 0) + 1;

  const kept = all.slice(0, MAX_PACKAGES);
  const truncated = all.length > MAX_PACKAGES;
  const graph = all.length > 0 ? buildGraph(all) : null;
  return {
    lockfiles: read,
    total: all.length,
    ecosystems,
    truncated,
    items: kept.map((pkg) => [pkg.ecosystem, pkg.name, pkg.version]),
    graph: graph && {
      ecosystems: graph.ecosystems,
      // Worked out over every package, unless the tree is so large that walking it once per dependency would hold the sync up.
      impact: graph.roots.length * all.length <= MAX_WALK ? directImpacts(all, graph) : [],
      // A tree cut short would say a package leaves when one past the cut still requires it: past the limit, only the figures are kept.
      ...(truncated ? {} : { roots: graph.roots, requires: graph.requires }),
    },
  };
};

/**
 * The dependencies declared by the manifests a lockfile stands for: the ones
 * in its folder and below it (workspaces). Every manifest of the repo when
 * there is none there.
 */
function declaredAt(declared: Dependency[], lockfile: string): Dependency[] {
  const folder = lockfile.slice(0, lockfile.lastIndexOf('/') + 1);
  const below = declared.filter((dependency) => dependency.manifest.startsWith(folder));
  return below.length > 0 ? below : declared;
}

/**
 * A package two lockfiles pin: it requires what either says, and is asked for
 * when either says so. Whether it is stays open only while neither says.
 */
function merge(known: LockedPackage | undefined, pkg: LockedPackage): LockedPackage {
  if (!known) return pkg;
  const direct = known.direct === true || pkg.direct === true ? true : known.direct ?? pkg.direct;
  return {
    ...known,
    ...(known.requires || pkg.requires ? { requires: [...(known.requires ?? []), ...(pkg.requires ?? [])] } : {}),
    ...(direct !== undefined ? { direct } : {}),
  };
}
