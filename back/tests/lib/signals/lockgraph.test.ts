import { describe, expect, it } from 'vitest';
import type { LockedPackage } from '@back/lib/signals/lockfiles';
import { buildGraph, directImpacts, packageKey, simulateRemoval } from '@back/lib/signals/lockgraph';

type Spec = [name: string, requires?: string[], direct?: boolean];
const npm = (specs: Spec[], ecosystem: LockedPackage['ecosystem'] = 'npm'): LockedPackage[] => specs.map(([name, requires, direct]) => ({
  ecosystem, name, version: '1.0.0',
  ...(requires ? { requires: requires.map((required): [string, string] => [required, '1.0.0']) } : {}),
  ...(direct === undefined ? {} : { direct }),
}));

/**
 * app asks for express, lodash and vitest.
 * express → body-parser → debug → ms;  express → debug;  vitest → debug, chai;  lodash stands alone.
 */
const packages = npm([
  ['express', ['body-parser', 'debug'], true], ['body-parser', ['debug'], false], ['debug', ['ms'], false], ['ms', [], false],
  ['lodash', [], true], ['vitest', ['debug', 'chai'], true], ['chai', [], false], ['orphan', ['ms'], false],
]);
const names = (indexes: number[]) => indexes.map((index) => packages[index].name);

describe('the tree of a lockfile', () => {
  const graph = buildGraph(packages, [])!;

  it('links each package to what it requires, and starts from what the project asks for', () => {
    expect(names(graph.roots)).toEqual(['express', 'lodash', 'vitest']);
    expect(graph.requires.map(names)).toEqual([['body-parser', 'debug'], ['debug'], ['ms'], [], [], ['debug', 'chai'], [], ['ms']]);
    expect(graph.ecosystems).toEqual(['npm']);
  });

  it('counts what each direct dependency brings, and what only it brings', () => {
    expect(directImpacts(packages, graph)).toEqual([
      // express and body-parser leave with it; debug and ms stay, vitest needs them.
      ['npm', 'express', 4, 2],
      ['npm', 'vitest', 4, 2],
      ['npm', 'lodash', 1, 1],
    ]);
  });

  it('simulates removing one dependency, or several at once', () => {
    const remove = (...removed: string[]) => simulateRemoval(packages, graph, new Set(removed.map((name) => packageKey('npm', name))));

    // The tree is what the project reaches: the orphan the lockfile still lists is not in it.
    expect(remove('express')).toEqual({ tree: 7, removed: [0, 1] });
    expect(names(remove('lodash').removed)).toEqual(['lodash']);
    // What two dependencies share leaves only when both do.
    expect(names(remove('express', 'vitest').removed)).toEqual(['express', 'body-parser', 'debug', 'ms', 'vitest', 'chai']);
    // Not asked for by the project itself: nothing to remove.
    expect(remove('debug').removed).toEqual([]);
    expect(remove('nowhere').removed).toEqual([]);
  });

  it('keeps a dependency another one requires: only the project stops asking for it', () => {
    const shared = npm([['a', ['b'], true], ['b', ['c'], true], ['c', [], false]]);
    const tree = buildGraph(shared, [])!;
    expect(directImpacts(shared, tree)).toEqual([['npm', 'a', 3, 1], ['npm', 'b', 2, 0]]);
    expect(simulateRemoval(shared, tree, new Set([packageKey('npm', 'b')])).removed).toEqual([]);
  });

  it('survives a cycle', () => {
    const cyclic = npm([['a', ['b'], true], ['b', ['a', 'c'], false], ['c', ['b'], false], ['d', [], true]]);
    expect(directImpacts(cyclic, buildGraph(cyclic, [])!)).toEqual([['npm', 'a', 3, 3], ['npm', 'd', 1, 1]]);
  });

  it('takes the declared packages as the roots when the lockfile does not say what the project asks for', () => {
    const unsaid = npm([['Typing_Extensions', []], ['httpx', ['anyio']], ['anyio', ['typing-extensions']], ['typing-extensions', []]], 'pypi')
      .filter((pkg) => pkg.name !== 'Typing_Extensions');
    const graph = buildGraph(unsaid, [{ ecosystem: 'pypi', name: 'HTTPX' }, { ecosystem: 'pypi', name: 'not-pinned' }, { ecosystem: 'npm', name: 'anyio' }])!;
    expect(graph.roots).toEqual([0]);
    expect(directImpacts(unsaid, graph)).toEqual([['pypi', 'httpx', 3, 3]]);
  });

  it('removes every pinned version of a dependency the project asks for by name', () => {
    const twice: LockedPackage[] = [
      { ecosystem: 'npm', name: 'react', version: '18.3.1', requires: [['scheduler', '0.23.0']], direct: true },
      { ecosystem: 'npm', name: 'react', version: '19.1.0', requires: [['scheduler', '0.26.0']], direct: true },
      { ecosystem: 'npm', name: 'scheduler', version: '0.23.0', requires: [], direct: false },
      { ecosystem: 'npm', name: 'scheduler', version: '0.26.0', requires: [], direct: false },
    ];
    expect(directImpacts(twice, buildGraph(twice, [])!)).toEqual([['npm', 'react', 4, 4]]);
  });

  it('knows no tree for the ecosystems whose lockfiles record none, and none at all without one', () => {
    const mixed: LockedPackage[] = [...npm([['react', [], true]]), { ecosystem: 'go', name: 'go.uber.org/zap', version: 'v1.27.0' }];
    const graph = buildGraph(mixed, [{ ecosystem: 'go', name: 'go.uber.org/zap' }])!;
    expect(graph.ecosystems).toEqual(['npm']);
    expect(directImpacts(mixed, graph)).toEqual([['npm', 'react', 1, 1]]);
    expect(buildGraph([{ ecosystem: 'go', name: 'go.uber.org/zap', version: 'v1.27.0' }], [])).toBeNull();
    expect(buildGraph([], [])).toBeNull();
  });
});
