import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryEnv, mockEnv, repoRecord } from '../helpers';

vi.mock('@back/lib/github', () => ({
  getReposWithMetrics: vi.fn(), getRepoDetails: vi.fn(), getRepoReadme: vi.fn(), archiveRepo: vi.fn(), checkRepoHealth: vi.fn(),
}));

import app from '@back/index';
import type { Storage } from '@back/application/ports/storage';

let env: any;
let storage: Storage;
const get = async (path: string) => {
  const res = await app.request(path, { headers: { Authorization: `Bearer ${mockEnv.API_KEY}` } }, env);
  return { status: res.status, body: await res.json() as any };
};
const post = async (path: string, body: unknown) => {
  const res = await app.request(path, {
    method: 'POST', body: JSON.stringify(body),
    headers: { Authorization: `Bearer ${mockEnv.API_KEY}`, 'Content-Type': 'application/json' },
  }, env);
  return { status: res.status, body: await res.json() as any };
};
const dep = (ecosystem: string, name: string, version: string) => ({ ecosystem, name, version, major: version.replace(/\D*(\d+).*/, '$1'), scope: 'prod', manifest: 'package.json' });

describe('dependencies with lockfiles', () => {
  beforeEach(async () => {
    ({ env, storage } = memoryEnv());
    await storage.repos.refreshFromGitHub([repoRecord('acme/api'), repoRecord('acme/web'), repoRecord('acme/old', { is_archived: true })]);
    await storage.signals.upsertSignal('acme/api', 'dependencies', { items: [dep('npm', 'react', '^18.2.0'), dep('pypi', 'PyYAML', '>=6')], runtimes: [] });
    await storage.signals.upsertSignal('acme/api', 'lockfile', { total: 4, items: [
      ['npm', 'react', '18.3.1'], ['npm', 'lodash', '4.17.20'], ['npm', 'lodash', '4.17.21'], ['pypi', 'pyyaml', '6.0.2'],
    ] });
    await storage.signals.upsertSignal('acme/web', 'dependencies', { items: [dep('npm', 'react', '^19.0.0'), dep('npm', 'lodash', '^4.17.0')], runtimes: [] });
    await storage.signals.upsertSignal('acme/web', 'lockfile', { total: 2, items: [['npm', 'react', '19.1.0'], ['npm', 'lodash', '4.17.21']] });
    await storage.signals.upsertSignal('acme/old', 'lockfile', { total: 1, items: [['npm', 'lodash', '3.10.1']] });
  });

  it('adds the resolved version of each declared dependency to the inventory', async () => {
    const { body } = await get('/api/dependencies');
    expect(body.locked).toEqual({ repos: 2, packages: 6 });

    const usage = (name: string, repo: string) => body.packages.find((pkg: any) => pkg.name === name).usages.find((u: any) => u.repo === repo);
    expect(usage('react', 'acme/api')).toMatchObject({ version: '^18.2.0', resolved: ['18.3.1'] });
    expect(usage('react', 'acme/web')).toMatchObject({ version: '^19.0.0', resolved: ['19.1.0'] });
    // Python names match whatever their case or separators.
    expect(usage('pyyaml', 'acme/api').resolved).toEqual(['6.0.2']);
  });

  it('leaves the resolved version empty for a repo without a lockfile', async () => {
    await storage.signals.upsertSignal('acme/web', 'lockfile', { total: 0, items: [] });
    const { body } = await get('/api/dependencies');
    expect(body.packages.find((pkg: any) => pkg.name === 'lodash').usages[0].resolved).toEqual([]);
    expect(body.locked).toEqual({ repos: 1, packages: 4 });
  });

  it('takes a Composer package for one however its name is written', async () => {
    await storage.signals.upsertSignal('acme/web', 'dependencies', { items: [dep('composer', 'Acme/Http', '^7.0')], runtimes: [] });
    await storage.signals.upsertSignal('acme/web', 'lockfile', { total: 1, items: [['composer', 'acme/http', '7.9.2']] });
    const { body } = await get('/api/dependencies');
    expect(body.packages.find((pkg: any) => pkg.ecosystem === 'composer').usages[0]).toMatchObject({ resolved: ['7.9.2'], imports: null });
  });

  describe('limited to a list of repos', () => {
    it('builds the inventory from those repos only, so shared and divergent packages are theirs', async () => {
      const all = (await post('/api/dependencies', {})).body;
      expect(all.repos_synced).toBe(2);
      expect(all.packages.find((pkg: any) => pkg.name === 'react')).toMatchObject({ repo_count: 2, divergent: true });

      const { status, body } = await post('/api/dependencies', { repos: ['acme/web', 'acme/gone'] });
      expect(status).toBe(200);
      expect(body).toMatchObject({ repos_synced: 1, locked: { repos: 1, packages: 2 } });
      expect(body.packages.map((pkg: any) => pkg.name).sort()).toEqual(['lodash', 'react']);
      expect(body.packages.find((pkg: any) => pkg.name === 'react')).toMatchObject({ repo_count: 1, divergent: false, majors: ['19'] });
    });

    it('covers no repo when the list is empty, and never one the dashboard does not list', async () => {
      expect((await post('/api/dependencies', { repos: [] })).body).toMatchObject({ repos_synced: 0, packages: [], runtimes: [] });
      expect((await post('/api/dependencies/locate', { name: 'lodash', repos: ['acme/old'] })).body.locations).toEqual([]);
    });

    it('locates a package within them', async () => {
      const { body } = await post('/api/dependencies/locate', { name: ' lodash ', repos: ['acme/web'] });
      expect(body).toMatchObject({ query: 'lodash', exact: true, repos: 1 });
      expect(body.locations.map((location: any) => location.repo)).toEqual(['acme/web']);
      expect((await post('/api/dependencies/locate', { name: 'a' })).status).toBe(400);
    });

    it('lists the vulnerabilities of those repos only', async () => {
      const found = { id: 'GHSA-1', aliases: [], ecosystem: 'npm', name: 'lodash', version: '4.17.15', severity: 'high', summary: 'x', fixed: null, url: 'https://osv.dev/vulnerability/GHSA-1' };
      await storage.signals.upsertSignal('acme/api', 'vulnerabilities', { enabled: true, checked: 40, total: 1, items: [found] });
      await storage.signals.upsertSignal('acme/web', 'vulnerabilities', { enabled: true, checked: 10, total: 1, items: [found] });

      const { body } = await post('/api/dependencies/vulnerabilities', { repos: ['acme/web'] });
      expect(body).toMatchObject({ enabled: false, repos_checked: 1, repos_affected: 1, packages_checked: 10, total: 1 });
      expect(body.items[0].repos).toEqual(['acme/web']);
      expect((await post('/api/dependencies/vulnerabilities', { repos: 'acme/web' })).status).toBe(400);
    });
  });

  describe('locating a package', () => {
    it('finds it in every active repo, saying whether it is declared or only transitive', async () => {
      const { body } = await get('/api/dependencies/locate?name=lodash');
      expect(body).toEqual({
        query: 'lodash', exact: true, repos: 2,
        locations: [
          { repo: 'acme/api', ecosystem: 'npm', name: 'lodash', versions: ['4.17.20', '4.17.21'], direct: false },
          { repo: 'acme/web', ecosystem: 'npm', name: 'lodash', versions: ['4.17.21'], direct: true },
        ],
      });
    });

    it('ignores case, and falls back to names that contain the text', async () => {
      expect((await get('/api/dependencies/locate?name=LODASH')).body.exact).toBe(true);

      const { body } = await get('/api/dependencies/locate?name=yam');
      expect(body).toMatchObject({ exact: false, repos: 1 });
      expect(body.locations).toEqual([{ repo: 'acme/api', ecosystem: 'pypi', name: 'pyyaml', versions: ['6.0.2'], direct: true }]);
    });

    it('answers empty when it is nowhere, and asks for a name', async () => {
      expect((await get('/api/dependencies/locate?name=left-pad')).body).toMatchObject({ exact: false, repos: 0, locations: [] });
      expect((await get('/api/dependencies/locate')).status).toBe(400);
      expect((await get('/api/dependencies/locate?name=a')).status).toBe(400);
    });

    it('requires authentication', async () => {
      expect((await app.request('/api/dependencies/locate?name=lodash', {}, env)).status).toBe(401);
    });
  });

  describe('known vulnerabilities', () => {
    const found = (id: string, name: string, version: string, severity: string) => ({
      id, aliases: [], ecosystem: 'npm', name, version, severity, summary: `${name} problem`, fixed: null, url: `https://osv.dev/vulnerability/${id}`,
    });

    it('lists them across active repos, worst and most widespread first', async () => {
      await storage.signals.upsertSignal('acme/api', 'vulnerabilities', { enabled: true, checked: 40, total: 2, truncated: true,
        items: [found('GHSA-1', 'lodash', '4.17.15', 'high'), found('GHSA-2', 'minimist', '1.2.0', 'critical')] });
      await storage.signals.upsertSignal('acme/web', 'vulnerabilities', { enabled: true, checked: 10, total: 2,
        items: [found('GHSA-1', 'lodash', '4.17.15', 'high'), found('GHSA-3', 'ws', '7.0.0', 'high')] });
      await storage.signals.upsertSignal('acme/old', 'vulnerabilities', { enabled: true, checked: 5, total: 1, items: [found('GHSA-9', 'old', '1.0.0', 'critical')] });

      const { status, body } = await get('/api/dependencies/vulnerabilities');
      expect(status).toBe(200);
      expect(body).toMatchObject({
        enabled: false, repos_checked: 2, repos_affected: 2, packages_checked: 50, total: 3, truncated: ['acme/api'],
        bySeverity: { critical: 1, high: 2, moderate: 0, low: 0, unknown: 0 },
      });
      expect(body.items.map((item: any) => [item.id, item.repos])).toEqual([
        ['GHSA-2', ['acme/api']], ['GHSA-1', ['acme/api', 'acme/web']], ['GHSA-3', ['acme/web']],
      ]);
    });

    it('is empty, and says whether the lookup is on, when nothing was checked', async () => {
      await storage.signals.upsertSignal('acme/api', 'vulnerabilities', { enabled: false });
      env.POLICY = 'signals: { known_vulnerabilities: true }';
      expect((await get('/api/dependencies/vulnerabilities')).body).toMatchObject({ enabled: true, repos_checked: 0, total: 0, items: [] });
    });
  });

  describe('the tree a dependency brings along', () => {
    /**
     * app asks for express, lodash and vitest:
     * express → body-parser → debug → ms;  vitest → debug, chai;  lodash alone.
     */
    const items = [
      ['npm', 'express', '4.18.2'], ['npm', 'body-parser', '1.20.1'], ['npm', 'debug', '4.3.4'], ['npm', 'ms', '2.1.3'],
      ['npm', 'lodash', '4.17.21'], ['npm', 'vitest', '3.2.4'], ['npm', 'chai', '5.1.0'],
    ];
    const graph = {
      ecosystems: ['npm'], roots: [0, 4, 5], requires: [[1], [2], [3], [], [], [2, 6], []],
      impact: [['npm', 'express', 4, 2], ['npm', 'vitest', 4, 2], ['npm', 'lodash', 1, 1]],
    };
    const found = (id: string, name: string, version: string) => ({ id, aliases: [], ecosystem: 'npm', name, version, severity: 'high', summary: '', fixed: null, url: '' });

    beforeEach(async () => {
      await storage.signals.upsertSignal('acme/api', 'dependencies', {
        items: [dep('npm', 'express', '^4.18.0'), dep('npm', 'lodash', '^4.17.0'), { ...dep('npm', 'lodash', '^4.17.0'), manifest: 'web/package.json' }, dep('npm', 'vitest', '^3.0.0')],
      });
      await storage.signals.upsertSignal('acme/api', 'lockfile', { total: 7, truncated: false, items, graph });
      await storage.signals.upsertSignal('acme/api', 'vulnerabilities', { enabled: true, items: [found('GHSA-body', 'body-parser', '1.20.1'), found('GHSA-ms', 'ms', '2.1.3')] });
      // Another repo with the same dependency and its own tree; one without a tree at all.
      await storage.signals.upsertSignal('acme/web', 'dependencies', { items: [dep('npm', 'express', '^4.18.0'), dep('npm', 'react', '^19.0.0')] });
      await storage.signals.upsertSignal('acme/web', 'lockfile', { total: 1, items: [['npm', 'express', '4.18.2']], graph: { ecosystems: ['npm'], roots: [0], requires: [[]], impact: [['npm', 'express', 30, 12]] } });
    });

    it('says in the inventory what each dependency brings into each repo, and what removing it would take off', async () => {
      const { body } = await get('/api/dependencies');
      const pkg = (name: string) => body.packages.find((candidate: any) => candidate.name === name);

      expect(pkg('express').usages.map((usage: any) => [usage.repo, usage.tree])).toEqual([
        ['acme/api', { brings: 4, exclusive: 2 }], ['acme/web', { brings: 30, exclusive: 12 }],
      ]);
      expect(pkg('express').tree).toEqual({ exclusive: 14, repos: 2 });
      // Declared in two manifests of one repo: counted once.
      expect(pkg('lodash').tree).toEqual({ exclusive: 1, repos: 1 });
      // Asked for by a repo whose lockfile does not pin it: nothing is known.
      expect(pkg('react')).toMatchObject({ tree: null, usages: [expect.objectContaining({ tree: null })] });
    });

    it('simulates removing a dependency: what leaves the tree, and the vulnerabilities that leave with it', async () => {
      const { status, body } = await get('/api/dependencies/removal?repo=acme/api&package=express');

      expect(status).toBe(200);
      expect(body).toEqual({
        repo: 'acme/api', available: true, packages: [{ name: 'express', status: 'direct' }],
        tree: 7, remaining: 5,
        // debug and ms stay: vitest requires them too.
        removed: [{ ecosystem: 'npm', name: 'express', version: '4.18.2' }, { ecosystem: 'npm', name: 'body-parser', version: '1.20.1' }],
        vulnerabilities: [{ id: 'GHSA-body', ecosystem: 'npm', name: 'body-parser', version: '1.20.1', severity: 'high' }],
        truncated: false,
      });
    });

    it('simulates removing several at once, which takes what they share', async () => {
      const { body } = await get('/api/dependencies/removal?repo=acme/api&package=express&package=vitest&package=express');

      expect(body.packages).toEqual([{ name: 'express', status: 'direct' }, { name: 'vitest', status: 'direct' }]);
      expect(body.removed.map((pkg: any) => pkg.name)).toEqual(['express', 'body-parser', 'debug', 'ms', 'vitest', 'chai']);
      expect(body.remaining).toBe(1);
      expect(body.vulnerabilities.map((finding: any) => finding.id)).toEqual(['GHSA-body', 'GHSA-ms']);
    });

    it('removes nothing for a package the project does not ask for itself, and says what it is', async () => {
      const { body } = await get('/api/dependencies/removal?repo=acme/api&package=debug&package=nowhere');

      expect(body.packages).toEqual([{ name: 'debug', status: 'transitive' }, { name: 'nowhere', status: 'absent' }]);
      expect(body).toMatchObject({ available: true, tree: 7, remaining: 7, removed: [], vulnerabilities: [] });
    });

    it('says so when the repo has no tree to simulate on', async () => {
      // acme/old has a lockfile signal from before trees were kept; acme/none was never synced.
      for (const repo of ['acme/old', 'acme/none']) {
        expect((await get(`/api/dependencies/removal?repo=${repo}&package=lodash`)).body).toEqual({
          repo, available: false, packages: [{ name: 'lodash', status: 'absent' }], tree: 0, remaining: 0, removed: [], vulnerabilities: [], truncated: false,
        });
      }
    });

    it('takes a name with its ecosystem for the package of that one alone, in a repo with the name in two', async () => {
      await storage.signals.upsertSignal('acme/web', 'lockfile', {
        total: 4, truncated: false,
        items: [['npm', 'redis', '4.6.0'], ['npm', '@redis/client', '1.5.0'], ['pypi', 'redis', '5.0.1'], ['pypi', 'async-timeout', '4.0.3']],
        graph: { ecosystems: ['npm', 'pypi'], roots: [0, 2], requires: [[1], [], [3], []], impact: [['npm', 'redis', 2, 2], ['pypi', 'redis', 2, 2]] },
      });
      const removed = async (query: string) => {
        const { body } = await get(`/api/dependencies/removal?repo=acme/web&${query}`);
        return [body.packages, body.removed.map((pkg: any) => `${pkg.ecosystem}:${pkg.name}`)];
      };

      expect(await removed('package=pypi:redis')).toEqual([[{ name: 'pypi:redis', status: 'direct' }], ['pypi:redis', 'pypi:async-timeout']]);
      expect(await removed('package=npm:redis&package=pypi:Redis')).toEqual([
        [{ name: 'npm:redis', status: 'direct' }, { name: 'pypi:Redis', status: 'direct' }], ['npm:redis', 'npm:@redis/client', 'pypi:redis', 'pypi:async-timeout'],
      ]);
      // A bare name is whichever package is called that; an ecosystem the tree has nothing of finds nothing.
      expect((await removed('package=redis'))[1]).toHaveLength(4);
      expect(await removed('package=cargo:redis')).toEqual([[{ name: 'cargo:redis', status: 'absent' }], []]);
    });

    it('simulates nothing on a tree too large to be kept whole, and says that is why', async () => {
      await storage.signals.upsertSignal('acme/web', 'lockfile', {
        total: 9000, truncated: true, items: [['npm', 'express', '4.18.2']], graph: { ecosystems: ['npm'], impact: [['npm', 'express', 30, 12]] },
      });

      expect((await get('/api/dependencies/removal?repo=acme/web&package=express')).body).toEqual({
        repo: 'acme/web', available: false, packages: [{ name: 'express', status: 'absent' }], tree: 0, remaining: 0, removed: [], vulnerabilities: [], truncated: true,
      });
      // What each dependency brings is still known.
      const express = (await get('/api/dependencies')).body.packages.find((pkg: any) => pkg.name === 'express');
      expect(express.usages.find((usage: any) => usage.repo === 'acme/web').tree).toEqual({ brings: 30, exclusive: 12 });
    });

    it('asks for a repo and at least one package, and requires authentication', async () => {
      expect((await get('/api/dependencies/removal?package=express')).status).toBe(400);
      expect((await get('/api/dependencies/removal?repo=not-a-repo&package=express')).status).toBe(400);
      expect((await get('/api/dependencies/removal?repo=acme/api')).status).toBe(400);
      expect((await get(`/api/dependencies/removal?repo=acme/api&package=${'x'.repeat(201)}`)).status).toBe(400);
      expect((await app.request('/api/dependencies/removal?repo=acme/api&package=express', {}, env)).status).toBe(401);
    });

    it('lists per repo what it declares and imports nowhere, with what removing all of it would take off', async () => {
      // acme/api imports nothing of express nor lodash; vitest is tooling, never imported and no leftover.
      await storage.signals.upsertSignal('acme/api', 'usage', { items: [['npm', 'chalk', 3, 3, 0]] });
      // acme/web imports express; it declares react, which its lockfile does not even pin.
      await storage.signals.upsertSignal('acme/web', 'usage', { items: [['npm', 'express', 9, 12, 1]] });
      // acme/old is archived: its files were read once, and it no longer counts.
      await storage.signals.upsertSignal('acme/old', 'usage', { items: [] });

      const { status, body } = await get('/api/dependencies/unused');

      expect(status).toBe(200);
      // Limited to a list of repos, it reads only those.
      const scoped = (await post('/api/dependencies/unused', { repos: ['acme/web'] })).body;
      expect(scoped.repos_read).toBe(1);
      expect(scoped.repos.map((entry: any) => entry.repo)).toEqual(['acme/web']);
      expect(body).toEqual({
        repos_read: 2,
        repos: [
          {
            repo: 'acme/api',
            packages: [
              { ecosystem: 'npm', name: 'express', version: '^4.18.0', scope: 'prod', manifest: 'package.json', tree: { brings: 4, exclusive: 2 } },
              // Declared in two manifests: listed once.
              { ecosystem: 'npm', name: 'lodash', version: '^4.17.0', scope: 'prod', manifest: 'package.json', tree: { brings: 1, exclusive: 1 } },
            ],
            // express, body-parser and lodash: debug and ms stay, vitest requires them. One vulnerability goes with body-parser.
            together: { tree: 7, removed: 3, vulnerabilities: 1 },
          },
          { repo: 'acme/web', packages: [{ ecosystem: 'npm', name: 'react', version: '^19.0.0', scope: 'prod', manifest: 'package.json', tree: null }], together: { tree: 1, removed: 0, vulnerabilities: 0 } },
        ],
      });
    });

    it('lists nothing where no source file was read, and no tree where the lockfiles record none', async () => {
      expect((await get('/api/dependencies/unused')).body).toEqual({ repos_read: 0, repos: [] });

      await storage.signals.upsertSignal('acme/web', 'usage', { items: [['npm', 'express', 9, 12, 1]] });
      await storage.signals.upsertSignal('acme/web', 'lockfile', { total: 1, items: [['npm', 'express', '4.18.2']] });
      expect((await get('/api/dependencies/unused')).body).toEqual({
        repos_read: 1,
        repos: [{ repo: 'acme/web', packages: [expect.objectContaining({ name: 'react', tree: null })], together: null }],
      });
      expect((await app.request('/api/dependencies/unused', {}, env)).status).toBe(401);
    });

    it('keeps the tree out of the signals of a repo and of the repo list', async () => {
      const detail = (await get('/api/repos/acme/api/signals')).body.signals.lockfile;
      expect(detail.items).toHaveLength(7);
      expect(detail.graph).toBeUndefined();

      const { body } = await get('/api/repos');
      const listed = body.find((repo: any) => repo.full_name === 'acme/api');
      expect(listed.signals.lockfile).toMatchObject({ total: 7 });
      expect(listed.signals.lockfile.graph).toBeUndefined();
      expect(listed.signals.lockfile.items).toBeUndefined();
    });
  });
});
