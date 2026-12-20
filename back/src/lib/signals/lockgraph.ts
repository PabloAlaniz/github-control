/**
 * The dependency tree a repo's lockfiles describe: which pinned packages the
 * project asks for itself, and what each package requires. Enough to tell
 * what a direct dependency brings along, and what would leave the tree if it
 * were removed. Pure.
 */
import { lockedKey, type LockedPackage } from './lockfiles';

export interface LockGraph {
  /** Per package, the positions in the list of the packages it requires. */
  requires: number[][];
  /** Positions of the packages the project asks for itself. */
  roots: number[];
  /** Ecosystems whose lockfiles record what requires what: the tree of the others is not known. */
  ecosystems: string[];
}

/** What removing one direct dependency would do: `[ecosystem, name, brings, exclusive]`. */
export type ImpactRow = [ecosystem: string, name: string, brings: number, exclusive: number];

/** A package's name as it is compared: Python names ignoring case and `-`/`_`/`.`, NuGet ones ignoring case. */
export const packageKey = (ecosystem: string, name: string) =>
  `${ecosystem}\n${ecosystem === 'pypi' ? name.toLowerCase().replace(/[-_.]+/g, '-') : ecosystem === 'nuget' ? name.toLowerCase() : name}`;

/** A dependency a manifest declares: `version` is the range as written, when it is known. */
export interface Declared { ecosystem: string; name: string; version?: string }

/**
 * Settles which packages the project asks for itself where their lockfile
 * does not say (`poetry.lock`, a classic `yarn.lock`): the pinned packages
 * the manifests declare, by name. Of several versions of a name, the one
 * resolved for the range a manifest declares, when the lockfile keeps the
 * ranges. A package whose lockfile does say is left as it is.
 */
export function askedFor(packages: LockedPackage[], declared: Declared[]): LockedPackage[] {
  const wanted = new Map<string, Set<string>>();
  for (const { ecosystem, name, version = '' } of declared) {
    // `"mine": "npm:left-pad@^1.3.0"` asks for `left-pad` under another name.
    const alias = ecosystem === 'npm' ? /^npm:(.+)@[^@]*$/.exec(version)?.[1] : undefined;
    const key = packageKey(ecosystem, alias ?? name);
    wanted.set(key, (wanted.get(key) ?? new Set()).add(version));
  }
  const open = new Map<string, LockedPackage[]>();
  for (const pkg of packages) {
    const key = packageKey(pkg.ecosystem, pkg.name);
    if (pkg.direct === undefined && wanted.has(key)) open.set(key, [...(open.get(key) ?? []), pkg]);
  }
  const direct = new Set<LockedPackage>();
  for (const [key, versions] of open) {
    const resolved = versions.filter((pkg) => pkg.ranges?.some((range) => wanted.get(key)!.has(range)));
    for (const pkg of resolved.length > 0 ? resolved : versions) direct.add(pkg);
  }
  return packages.map((pkg) => {
    const { ranges, ...rest } = pkg;
    return rest.direct === undefined ? { ...rest, direct: direct.has(pkg) } : rest;
  });
}

/**
 * The tree of a list of pinned packages: what each requires, and the ones the
 * project asks for itself, as their lockfile says or, where it does not, as
 * `declared` does (`askedFor`). A package of a file that records no tree
 * (`go.sum`, a plain list of pins) is not part of it. Null when no lockfile
 * records what requires what.
 */
export function buildGraph(packages: LockedPackage[], declared: Declared[] = []): LockGraph | null {
  const position = new Map(packages.map((pkg, index) => [lockedKey(pkg), index]));
  const ecosystems = [...new Set(packages.filter((pkg) => pkg.requires !== undefined).map((pkg) => pkg.ecosystem))].sort();
  if (ecosystems.length === 0) return null;

  const requires = packages.map((pkg) => [...new Set((pkg.requires ?? [])
    .map(([name, version]) => position.get(lockedKey({ ecosystem: pkg.ecosystem, name, version })))
    .filter((index): index is number => index !== undefined))]);

  const roots = askedFor(packages, declared)
    .map((pkg, index) => ({ pkg, index }))
    .filter(({ pkg }) => pkg.direct === true && pkg.requires !== undefined)
    .map(({ index }) => index);
  return { requires, roots, ecosystems };
}

/** Marks every package reachable from the given ones, themselves included. */
function reach(graph: LockGraph, from: number[]): Uint8Array {
  const seen = new Uint8Array(graph.requires.length);
  const stack = from.filter((index) => index >= 0 && index < seen.length);
  for (const index of stack) seen[index] = 1;
  while (stack.length > 0) {
    for (const next of graph.requires[stack.pop()!] ?? []) {
      if (next < seen.length && !seen[next]) { seen[next] = 1; stack.push(next); }
    }
  }
  return seen;
}

const count = (seen: Uint8Array) => seen.reduce((sum, mark) => sum + mark, 0);

/**
 * The packages that would leave the tree if the project stopped asking for
 * the given ones (by `packageKey`): those nothing else it asks for requires.
 * A package that is also required by another dependency stays, with what it
 * brings. Positions in the list, plus the size of the tree before.
 */
export function simulateRemoval(packages: { ecosystem: string; name: string }[], graph: LockGraph, remove: Set<string>): { tree: number; removed: number[] } {
  const stays = (index: number) => !remove.has(packageKey(packages[index].ecosystem, packages[index].name));
  const before = reach(graph, graph.roots);
  const after = reach(graph, graph.roots.filter(stays));
  const removed: number[] = [];
  for (let index = 0; index < before.length; index++) if (before[index] && !after[index]) removed.push(index);
  return { tree: count(before), removed };
}

/**
 * For each dependency the project asks for: how many packages it brings
 * (itself included), and how many of those only it brings, which is what
 * removing it would take off the tree. Largest saving first.
 */
export function directImpacts(packages: { ecosystem: string; name: string }[], graph: LockGraph): ImpactRow[] {
  const size = graph.requires.length;
  const groups = new Map<string, number[]>();
  for (const root of graph.roots) {
    if (root < 0 || root >= size) continue;
    const key = packageKey(packages[root].ecosystem, packages[root].name);
    groups.set(key, [...(groups.get(key) ?? []), root]);
  }
  // The tree as two flat arrays: it is walked once per dependency, thousands of times over in a large repo.
  const starts = new Int32Array(size + 1);
  for (let index = 0; index < size; index++) starts[index + 1] = starts[index] + graph.requires[index].length;
  const edges = new Int32Array(starts[size]);
  for (let index = 0; index < size; index++) edges.set(graph.requires[index], starts[index]);

  // A package only one dependency reaches is what removing that one would take off the tree.
  const lastReachedBy = new Int32Array(size).fill(-1);
  const reachedBy = new Uint32Array(size);
  const stack = new Int32Array(size);
  const rows = [...groups.values()].map((roots, group) => {
    let brings = 0;
    let top = 0;
    for (const root of roots) { lastReachedBy[root] = group; stack[top++] = root; }
    while (top > 0) {
      const at = stack[--top];
      brings++;
      reachedBy[at]++;
      for (let edge = starts[at]; edge < starts[at + 1]; edge++) {
        const next = edges[edge];
        if (next < size && lastReachedBy[next] !== group) { lastReachedBy[next] = group; stack[top++] = next; }
      }
    }
    return { root: roots[0], brings, exclusive: 0 };
  });
  for (let index = 0; index < size; index++) if (reachedBy[index] === 1) rows[lastReachedBy[index]].exclusive++;
  return rows
    .map(({ root, brings, exclusive }): ImpactRow => [packages[root].ecosystem, packages[root].name, brings, exclusive])
    .sort((a, b) => b[3] - a[3] || b[2] - a[2] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}
