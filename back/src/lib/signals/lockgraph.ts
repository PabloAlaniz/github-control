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

/**
 * The tree of a list of pinned packages. The project's own dependencies are
 * the ones a lockfile marks as such; for an ecosystem whose lockfiles do not
 * say (`poetry.lock`, a classic `yarn.lock`), the pinned packages the
 * manifests declare, by name. Null when no lockfile records what requires what.
 */
export function buildGraph(packages: LockedPackage[], declared: { ecosystem: string; name: string }[]): LockGraph | null {
  const position = new Map(packages.map((pkg, index) => [lockedKey(pkg), index]));
  const ecosystems = [...new Set(packages.filter((pkg) => pkg.requires !== undefined).map((pkg) => pkg.ecosystem))].sort();
  if (ecosystems.length === 0) return null;

  const requires = packages.map((pkg) => [...new Set((pkg.requires ?? [])
    .map(([name, version]) => position.get(lockedKey({ ecosystem: pkg.ecosystem, name, version })))
    .filter((index): index is number => index !== undefined))]);

  const told = new Set(packages.filter((pkg) => pkg.direct !== undefined).map((pkg) => pkg.ecosystem));
  const asked = new Set(declared.map((dependency) => packageKey(dependency.ecosystem, dependency.name)));
  const roots = packages
    .map((pkg, index) => ({ pkg, index }))
    .filter(({ pkg }) => ecosystems.includes(pkg.ecosystem) && (told.has(pkg.ecosystem) ? pkg.direct === true : asked.has(packageKey(pkg.ecosystem, pkg.name))))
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
  const groups = new Map<string, number[]>();
  for (const root of graph.roots) {
    const key = packageKey(packages[root].ecosystem, packages[root].name);
    groups.set(key, [...(groups.get(key) ?? []), root]);
  }
  const tree = count(reach(graph, graph.roots));
  return [...groups.entries()]
    .map(([key, roots]): ImpactRow => {
      const others = graph.roots.filter((root) => !roots.includes(root));
      return [packages[roots[0]].ecosystem, packages[roots[0]].name, count(reach(graph, roots)), tree - count(reach(graph, others))];
    })
    .sort((a, b) => b[3] - a[3] || b[2] - a[2] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}
