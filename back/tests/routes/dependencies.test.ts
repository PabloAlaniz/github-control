import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryEnv, mockEnv, repoRecord } from '../helpers';

vi.mock('@back/lib/github', () => ({
  getReposWithMetrics: vi.fn(), getRepoDetails: vi.fn(), getRepoReadme: vi.fn().mockResolvedValue(null),
  archiveRepo: vi.fn(), checkRepoHealth: vi.fn(),
}));

const mockRepoGet = vi.fn();
const mockGetTree = vi.fn();
const mockGetContent = vi.fn();
vi.mock('@back/lib/github/client', () => ({
  getOctokit: () => ({
    repos: { get: mockRepoGet, getContent: mockGetContent },
    git: { getTree: mockGetTree },
  }),
}));

import app from '@back/index';
import type { Storage } from '@back/application/ports/storage';
import { buildDependencyInventory, majorsBehind } from '@back/services/dependency.service';

let env: any;
let storage: Storage;
const request = (path: string, init: RequestInit = {}) =>
  app.request(path, { ...init, headers: { Authorization: `Bearer ${mockEnv.API_KEY}` } }, env);
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const item = (name: string, version: string, major: string | null, scope = 'prod') =>
  ({ ecosystem: 'npm', name, version, major, scope, manifest: 'package.json' });

describe('dependencies', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    ({ env, storage } = memoryEnv());
    await storage.repos.refreshFromGitHub([
      repoRecord('acme/a'), repoRecord('acme/b'), repoRecord('acme/old', { is_archived: true }),
    ]);
  });

  describe('GET /api/dependencies', () => {
    it('aggregates packages across active repos and flags divergent majors and EOL runtimes', async () => {
      await storage.signals.upsertSignal('acme/a', 'dependencies', {
        items: [item('react', '^17.0.2', '17'), item('vite', 'latest', null, 'dev')],
        runtimes: [
          { name: 'node', version: '18', source: '.nvmrc', release: '18', eolDate: '2025-04-30' },
          { name: 'go', version: '1.22', source: 'go.mod', release: '1', eolDate: null },
        ],
      });
      await storage.signals.upsertSignal('acme/b', 'dependencies', {
        items: [item('react', '^18.2.0', '18')],
        runtimes: [{ name: 'node', version: '99', source: '.nvmrc', release: '99', eolDate: '2999-01-01' }],
      });
      // Archived repos are not part of the inventory.
      await storage.signals.upsertSignal('acme/old', 'dependencies', { items: [item('react', '^16.0.0', '16')], runtimes: [] });

      const body = await (await request('/api/dependencies')).json();

      expect(body.repos_synced).toBe(2);
      expect(body.packages).toEqual([
        {
          ecosystem: 'npm', name: 'react', own: false, repo_count: 2, majors: ['17', '18'], divergent: true,
          specs: ['^17.0.2', '^18.2.0'], resolved_versions: [], imports: null, tree: null, latest: null,
          usages: [
            { repo: 'acme/a', version: '^17.0.2', major: '17', scope: 'prod', manifest: 'package.json', resolved: [], imports: null, behind: null, tree: null },
            { repo: 'acme/b', version: '^18.2.0', major: '18', scope: 'prod', manifest: 'package.json', resolved: [], imports: null, behind: null, tree: null },
          ],
        },
        expect.objectContaining({ name: 'vite', repo_count: 1, majors: [], divergent: false }),
      ]);
      expect(body.runtimes.map((r: any) => [r.repo, r.name, r.eol])).toEqual([
        ['acme/a', 'node', true], ['acme/a', 'go', null], ['acme/b', 'node', null],
      ]);
      // The release is worked out when read: what an older sync stored for go ("1") does not show.
      expect(body.runtimes.map((r: any) => r.release)).toEqual(['18', '1.22', '99']);
    });

    it('reads a range of runtime versions as what the repo supports, not as what it runs', async () => {
      const runtimes = (...versions: string[]) => ({ items: [], runtimes: versions.map((version) => ({ name: 'node', version, source: 'package.json' })) });
      // Stored by a sync from before ranges were read: the end of life of the minimum, as if the repo ran it.
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [], runtimes: [
        { name: 'node', version: '>=20', source: 'package.json', release: '20', eolDate: '2026-04-30' },
        { name: 'python', version: '>=3.9,<3.13', source: 'pyproject.toml' },
      ] });
      await storage.signals.upsertSignal('acme/b', 'dependencies', runtimes('20', '>=18 <21'));

      const inventory = await buildDependencyInventory({ config: env, storage }, new Date('2026-12-20T00:00:00Z'));

      expect(inventory.runtimes.map((r: any) => [r.repo, r.name, r.supports, r.eol, r.min_eol, r.eolDate])).toEqual([
        // No upper limit: nothing says it runs the release that reached its end of life, only that it still allows it.
        ['acme/a', 'node', '20+', null, true, null],
        ['acme/a', 'python', '3.9 - 3.12', false, true, '2028-10-31'],
        ['acme/b', 'node', '20', true, null, '2026-04-30'],
        // Every release the range allows is past its end of life.
        ['acme/b', 'node', '18 - 20', true, true, '2026-04-30'],
      ]);
    });

    it('judges the end of life by what a repo runs, when that is known', async () => {
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [], runtimes: [
        // "node >=20" with Node 26 in the image: nothing to report.
        { name: 'node', version: '>=20', source: 'package.json', runs: ['26'], runsIn: ['Dockerfile'] },
        { name: 'python', version: '>=3.9', source: 'pyproject.toml', runs: ['3.9', '3.13'], runsIn: ['.github/workflows/ci.yml'] },
      ] });
      // The floor allows anything, and what runs is a release long past its end of life.
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items: [], runtimes: [
        { name: 'node', version: '>=18', source: 'package.json', runs: ['18'], runsIn: ['Dockerfile', '.nvmrc'] },
      ] });

      const inventory = await buildDependencyInventory({ config: env, storage }, new Date('2026-12-20T00:00:00Z'));

      expect(inventory.runtimes.map((r: any) => [r.repo, r.name, r.supports, r.runs, r.runsIn, r.eol, r.min_eol, r.eolDate])).toEqual([
        ['acme/a', 'node', '20+', ['26'], ['Dockerfile'], false, null, '2029-04-30'],
        ['acme/a', 'python', '3.9+', ['3.9', '3.13'], ['.github/workflows/ci.yml'], false, true, '2029-10-31'],
        ['acme/b', 'node', '18+', ['18'], ['Dockerfile', '.nvmrc'], true, null, '2025-04-30'],
      ]);
    });

    it('works out the dates of stored runtimes again wherever they are read, not only in the inventory', async () => {
      // Stored when releases this old had no date: the signals of the repo and its list say what the inventory says.
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [], runtimes: [
        { name: 'node', version: '8', source: '.nvmrc', role: 'runs', release: '8', runs: ['8'], runsIn: ['.nvmrc'], eolDate: null, minEolDate: null },
        { name: 'python', version: '2.7.18', source: '.python-version', role: 'runs', release: null, runs: ['2.7'], runsIn: ['.python-version'], eolDate: null, minEolDate: null },
      ] });

      const inventory = await (await request('/api/dependencies')).json();
      const detail = await (await request('/api/repos/acme/a/signals')).json();
      const list = await (await request('/api/repos')).json();

      const dates = (runtimes: any[]) => runtimes.map((runtime) => [runtime.name, runtime.release, runtime.eolDate]);
      const expected = [['node', '8', '2019-12-31'], ['python', '2.7', '2020-01-01']];
      expect(dates(inventory.runtimes)).toEqual(expected);
      expect(dates(detail.signals.dependencies.runtimes)).toEqual(expected);
      expect(dates(list.find((repo: any) => repo.full_name === 'acme/a').signals.dependencies.runtimes)).toEqual(expected);
    });

    it('returns empty lists when nothing was synced', async () => {
      expect(await (await request('/api/dependencies')).json()).toEqual({
        repos_synced: 0, locked: { repos: 0, packages: 0 }, latest_versions: { enabled: false, repos_checked: 0 }, packages: [], runtimes: [],
      });
    });

    it('counts a package once per repo and tolerates signals without lists', async () => {
      await storage.signals.upsertSignal('acme/a', 'dependencies', {
        items: [item('zod', '^3.0.0', '3'), { ...item('zod', '^3.1.0', '3'), manifest: 'web/package.json' }],
      });
      await storage.signals.upsertSignal('acme/b', 'dependencies', {});

      const inventory = await buildDependencyInventory({ config: env, storage });

      expect(inventory.repos_synced).toBe(2);
      expect(inventory.packages[0]).toMatchObject({ name: 'zod', repo_count: 1, divergent: false });
      expect(inventory.packages[0].usages).toHaveLength(2);
    });

    it('takes the spellings of a Python package as one package, and those of an npm one as they are', async () => {
      const pypi = (name: string) => ({ ...item(name, '>=4', '4'), ecosystem: 'pypi', manifest: 'requirements.txt' });
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [pypi('typing_extensions'), item('lodash.merge', '^4.0.0', '4')] });
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items: [pypi('typing-extensions'), pypi('typing.extensions'), item('lodash-merge', '^4.0.0', '4')] });

      const { packages } = await buildDependencyInventory({ config: env, storage });

      expect(packages.map((pkg) => [pkg.ecosystem, pkg.name, pkg.repo_count])).toEqual([
        ['pypi', 'typing-extensions', 2], ['npm', 'lodash-merge', 1], ['npm', 'lodash.merge', 1],
      ]);
      expect(packages[0].usages.map((usage) => usage.repo)).toEqual(['acme/a', 'acme/b', 'acme/b']);
    });

    it('marks a Python package as own whichever of its spellings the pattern was written for', async () => {
      env.POLICY = "dependencies: { own: ['acme_toolkit*'] }";
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [{ ...item('acme_toolkit_lib', '>=1', '1'), ecosystem: 'pypi' }] });
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items: [{ ...item('acme-toolkit-lib', '>=1', '1'), ecosystem: 'pypi' }] });

      const { packages } = await buildDependencyInventory({ config: env, storage });

      expect(packages).toMatchObject([{ name: 'acme-toolkit-lib', own: true, repo_count: 2 }]);
    });
  });

  describe('own packages and version spread', () => {
    it('marks the packages the policy names as own, by name pattern', async () => {
      env.POLICY = "dependencies: { own: ['@acme/*', 'acme-*'] }";
      await storage.signals.upsertSignal('acme/a', 'dependencies', {
        items: [item('@acme/ui', '^2.0.0', '2'), item('acme-limit', '^1.0.0', '1'), item('@other/ui', '^1.0.0', '1'), item('react', '^18.0.0', '18')],
      });

      const { packages } = await (await request('/api/dependencies')).json();

      expect(Object.fromEntries(packages.map((pkg: any) => [pkg.name, pkg.own]))).toEqual({
        '@acme/ui': true, 'acme-limit': true, '@other/ui': false, react: false,
      });
    });

    it('marks nothing as own when the policy names no pattern', async () => {
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [item('@acme/ui', '^2.0.0', '2')] });
      const { packages } = await (await request('/api/dependencies')).json();
      expect(packages[0].own).toBe(false);
    });

    it('lists the distinct declarations and pinned versions of a package, even within one major', async () => {
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [item('hono', '^4.2.0', '4')] });
      await storage.signals.upsertSignal('acme/a', 'lockfile', { total: 2, items: [['npm', 'hono', '4.10.1'], ['npm', 'hono', '4.9.0']] });
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items: [item('hono', '^4.2.0', '4'), { ...item('hono', '4.13.0', '4'), manifest: 'api/package.json' }] });
      await storage.signals.upsertSignal('acme/b', 'lockfile', { total: 1, items: [['npm', 'hono', '4.9.0']] });

      const { packages } = await (await request('/api/dependencies')).json();

      expect(packages[0]).toMatchObject({
        name: 'hono', divergent: false, specs: ['4.13.0', '^4.2.0'], resolved_versions: ['4.9.0', '4.10.1'],
      });
    });
  });

  describe('imports', () => {
    it('says how many files import each package, in the repos whose files were read', async () => {
      const pypi = (name: string) => ({ ...item(name, '>=1', '1'), ecosystem: 'pypi', manifest: 'pyproject.toml' });
      await storage.signals.upsertSignal('acme/a', 'dependencies', {
        items: [item('react', '^18.0.0', '18'), { ...item('react', '^18.0.0', '18'), manifest: 'web/package.json' }, item('left-pad', '^1.0.0', '1'), pypi('PyYAML')],
      });
      await storage.signals.upsertSignal('acme/a', 'usage', {
        items: [['npm', 'react', 30, 41, 8], ['pypi', 'yaml', 1, 1, 0], ['npm', 'not-declared', 5, 5, 0]],
      });
      // Declared here too, but this repo's files were not read yet.
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items: [item('react', '^18.0.0', '18')] });

      const { packages } = await (await request('/api/dependencies')).json();
      const byName = Object.fromEntries(packages.map((pkg: any) => [pkg.name, pkg]));

      expect(byName.react.imports).toEqual({ files: 30, sites: 41, test_files: 8, kind: 'code', repos_read: 1, unused_repos: 0 });
      expect(byName.react.usages.map((u: any) => [u.repo, u.imports])).toEqual([
        ['acme/a', { files: 30, sites: 41, test_files: 8, kind: 'code' }], ['acme/a', { files: 30, sites: 41, test_files: 8, kind: 'code' }], ['acme/b', null],
      ]);
      expect(byName['left-pad'].imports).toEqual({ files: 0, sites: 0, test_files: 0, kind: 'none', repos_read: 1, unused_repos: 1 });
      expect(byName.pyyaml.imports).toEqual({ files: 1, sites: 1, test_files: 0, kind: 'code', repos_read: 1, unused_repos: 0 });
      expect(byName['not-declared']).toBeUndefined();
    });

    it('tells a package nothing imports from one only the tests import and from tooling nobody imports', async () => {
      const pypi = (name: string, scope = 'prod') => ({ ...item(name, '>=1', '1', scope), ecosystem: 'pypi', manifest: 'pyproject.toml' });
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [
        item('msw', '^2.0.0', '2'), item('typescript', '^5.0.0', '5'), item('@types/node', '^22.0.0', '22'), item('eslint-plugin-react', '^7.0.0', '7'),
        item('leftover', '^1.0.0', '1'), item('dev-leftover', '^1.0.0', '1', 'dev'),
        // Declared twice in the repo: a production declaration is enough to expect imports.
        item('both', '^1.0.0', '1', 'dev'), { ...item('both', '^1.0.0', '1'), manifest: 'web/package.json' },
        pypi('pytest', 'dev'), pypi('gunicorn'), pypi('Psycopg2_Binary'), pypi('requests'),
      ] });
      await storage.signals.upsertSignal('acme/a', 'usage', { items: [['npm', 'msw', 0, 0, 6], ['pypi', 'pytest', 0, 0, 40]] });
      // Elsewhere the same package is imported: the total says so, and still counts the repo that does not.
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items: [item('leftover', '^1.0.0', '1'), item('typescript', '^5.0.0', '5')] });
      await storage.signals.upsertSignal('acme/b', 'usage', { items: [['npm', 'leftover', 3, 3, 0], ['npm', 'typescript', 1, 1, 0]] });

      const { packages } = await buildDependencyInventory({ config: env, storage });
      const kinds = Object.fromEntries(packages.map((pkg) => [pkg.name, [pkg.imports?.kind, pkg.imports?.unused_repos, ...pkg.usages.map((usage) => usage.imports?.kind)]]));

      expect(kinds).toEqual({
        msw: ['tests', 0, 'tests'],
        typescript: ['code', 0, 'tool', 'code'],
        '@types/node': ['tool', 0, 'tool'],
        'eslint-plugin-react': ['tool', 0, 'tool'],
        leftover: ['code', 1, 'none', 'code'],
        'dev-leftover': ['tool', 0, 'tool'],
        both: ['none', 1, 'none', 'none'],
        pytest: ['tests', 0, 'tests'],
        gunicorn: ['tool', 0, 'tool'],
        'psycopg2-binary': ['tool', 0, 'tool'],
        requests: ['none', 1, 'none'],
      });
    });

    it('matches Composer packages by namespace, and calls unused only what nothing else would load', async () => {
      const composer = (name: string, extra: object = {}, scope = 'prod') => ({ ...item(name, '^1.0', '1', scope), ecosystem: 'composer', manifest: 'composer.json', ...extra });
      const items = [
        composer('acme/jwt', { modules: ['acme\\jwt'] }), composer('acme/leftover', { modules: ['acme\\leftover'] }),
        composer('acme/driver', { modules: ['acme\\driver'], implicit: true }), composer('acme/dev', { modules: ['acme\\dev'] }, 'dev'), composer('acme/unknown'),
      ];
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items });
      await storage.signals.upsertSignal('acme/a', 'usage', { readers: ['js', 'py', 'php'], items: [['composer', 'acme\\jwt', 2, 4, 1]] });
      // Its files were read before PHP was.
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items });
      await storage.signals.upsertSignal('acme/b', 'usage', { items: [] });

      const { packages } = await buildDependencyInventory({ config: env, storage });
      expect(Object.fromEntries(packages.map((pkg) => [pkg.name, pkg.usages.map((usage) => usage.imports?.kind ?? null)]))).toEqual({
        'acme/jwt': ['code', null], 'acme/leftover': ['none', null], 'acme/driver': ['tool', null], 'acme/dev': ['tool', null], 'acme/unknown': [null, null],
      });
    });

    it('matches a Python package imported under another name, as the repo that publishes it or the policy says', async () => {
      const pypi = (name: string) => ({ ...item(name, '>=1', '1'), ecosystem: 'pypi', manifest: 'pyproject.toml' });
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [pypi('acme-toolkit-lib'), pypi('acme-billing'), pypi('unmapped-lib')] });
      await storage.signals.upsertSignal('acme/a', 'usage', { items: [
        ['pypi', 'acme_toolkit', 12, 30, 2], ['pypi', 'billing', 3, 3, 0], ['pypi', 'billing_v2', 1, 1, 0], ['pypi', 'unmapped', 5, 5, 0],
      ] });
      // The repo that publishes them: one read right from its tree, one the policy corrects.
      await storage.signals.upsertSignal('acme/b', 'dependencies', {
        items: [], provides: [{ ecosystem: 'pypi', name: 'Acme_Toolkit_Lib', modules: ['acme_toolkit'] }, { ecosystem: 'pypi', name: 'acme-billing', modules: ['billing'] }],
      });
      const files = async () => Object.fromEntries((await buildDependencyInventory({ config: env, storage })).packages.map((pkg) => [pkg.name, pkg.imports?.files]));

      expect(await files()).toEqual({ 'acme-toolkit-lib': 12, 'acme-billing': 3, 'unmapped-lib': 0 });

      env.POLICY = 'dependencies: { modules: { acme_billing: [billing_v2], unmapped-lib: [unmapped] } }';
      expect(await files()).toEqual({ 'acme-toolkit-lib': 12, 'acme-billing': 1, 'unmapped-lib': 5 });
    });

    it('adds the folders found in the repo that publishes a package to what its name says, unless one of them is that', async () => {
      const pypi = (name: string) => ({ ...item(name, '>=1', '1'), ecosystem: 'pypi', manifest: 'pyproject.toml' });
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [pypi('acme-namespaced'), pypi('acme-plain')] });
      await storage.signals.upsertSignal('acme/a', 'usage', { items: [['pypi', 'acme.namespaced', 4, 4, 0], ['pypi', 'helpers', 2, 2, 0], ['pypi', 'acme_plain', 1, 1, 0], ['pypi', 'extras', 9, 9, 0]] });
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items: [], provides: [
        // A folder that is not the package (its own is in a namespace the tree did not give away): it must not hide the real imports.
        { ecosystem: 'pypi', name: 'acme-namespaced', modules: ['helpers'] },
        // The folder its name says, and another one it ships.
        { ecosystem: 'pypi', name: 'acme-plain', modules: ['acme_plain', 'extras'] },
      ] });

      const { packages } = await buildDependencyInventory({ config: env, storage });
      expect(Object.fromEntries(packages.map((pkg) => [pkg.name, pkg.imports?.files]))).toEqual({ 'acme-namespaced': 6, 'acme-plain': 10 });
    });

    it('does not call unused a package missing from a list of imports that was cut at its limit', async () => {
      await storage.signals.upsertSignal('acme/a', 'dependencies', { items: [item('react', '^18.0.0', '18'), item('rarely-used', '^1.0.0', '1')] });
      await storage.signals.upsertSignal('acme/a', 'usage', { truncated: true, items: [['npm', 'react', 30, 41, 8]] });
      // Stored before lists said they were cut: one as long as the limit is taken for cut.
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items: [item('rarely-used', '^1.0.0', '1')] });
      await storage.signals.upsertSignal('acme/b', 'usage', { items: Array.from({ length: 3000 }, (_, index) => ['npm', `module-${index}`, 1, 1, 0]) });

      const { packages } = await buildDependencyInventory({ config: env, storage });
      const byName = Object.fromEntries(packages.map((pkg) => [pkg.name, pkg]));

      expect(byName.react.usages[0].imports).toMatchObject({ files: 30, kind: 'code' });
      expect(byName['rarely-used'].usages.map((usage) => usage.imports)).toEqual([null, null]);
      expect(byName['rarely-used'].imports).toBeNull();
    });

    it('keeps the imports out of the signals of a repo', async () => {
      await storage.signals.upsertSignal('acme/a', 'usage', { tree_sha: 't', files_read: 1, total: 0, items: [] });
      await storage.signals.upsertSignal('acme/a', 'release', { latest: null });
      const body = await (await request('/api/repos/acme/a/signals')).json();
      expect(JSON.stringify(body)).toContain('release');
      expect(JSON.stringify(body)).not.toContain('usage');
    });
  });

  describe('latest versions', () => {
    it('says what the registry serves and how far behind each repo declares', async () => {
      env.POLICY = 'signals: { latest_versions: true }';
      const pypi = (name: string, version: string, major: string) => ({ ...item(name, version, major), ecosystem: 'pypi', manifest: 'pyproject.toml' });
      await storage.signals.upsertSignal('acme/a', 'dependencies', {
        items: [item('react', '^17.0.2', '17'), item('vite', 'latest', null), pypi('Fast_API', '>=0.110', '0.110'), item('unlisted', '^1.0.0', '1'),
          { ...item('laravel/framework', '^10.0', '10'), ecosystem: 'composer', manifest: 'composer.json' }],
      });
      await storage.signals.upsertSignal('acme/b', 'dependencies', { items: [item('react', '^19.0.0', '19')] });
      await storage.signals.upsertSignal('acme/a', 'registry', {
        enabled: true,
        items: [
          { ecosystem: 'npm', name: 'react', latest: '19.1.0', published_at: '2026-06-01T00:00:00.000Z', deprecated: null },
          { ecosystem: 'npm', name: 'vite', latest: '8.0.1', published_at: null, deprecated: 'moved' },
          { ecosystem: 'pypi', name: 'fast-api', latest: '0.115.2', published_at: null, deprecated: null },
          { ecosystem: 'composer', name: 'laravel/framework', latest: '13.2.0', published_at: null, deprecated: null },
        ],
      });

      const body = await (await request('/api/dependencies')).json();
      const byName = Object.fromEntries(body.packages.map((pkg: any) => [pkg.name, pkg]));

      expect(body.latest_versions).toEqual({ enabled: true, repos_checked: 1 });
      expect(byName.react.latest).toEqual({ latest: '19.1.0', major: '19', published_at: '2026-06-01T00:00:00.000Z', deprecated: null });
      // The answer one repo got serves every repo that declares the package.
      expect(byName.react.usages.map((u: any) => [u.repo, u.behind])).toEqual([['acme/a', 2], ['acme/b', 0]]);
      expect(byName.vite).toMatchObject({ latest: { latest: '8.0.1', deprecated: 'moved' }, usages: [expect.objectContaining({ behind: null })] });
      expect(byName['fast-api']).toMatchObject({ latest: { major: '0.115' }, usages: [expect.objectContaining({ behind: 1 })] });
      expect(byName['laravel/framework']).toMatchObject({ latest: { major: '13' }, usages: [expect.objectContaining({ behind: 3 })] });
      expect(byName.unlisted).toMatchObject({ latest: null, usages: [expect.objectContaining({ behind: null })] });
    });

    it('counts major versions behind, and every minor as a step before 1.0', () => {
      expect(majorsBehind('17', '19.1.0')).toBe(2);
      expect(majorsBehind('19', '19.1.0')).toBe(0);
      expect(majorsBehind('20', '19.1.0')).toBe(0);
      expect(majorsBehind('0.95', '1.2.0')).toBe(1);
      expect(majorsBehind('0.110', '0.115.2')).toBe(1);
      expect(majorsBehind('0.115', '0.115.2')).toBe(0);
      expect(majorsBehind('0.120', '0.115.2')).toBe(0);
      expect(majorsBehind(null, '1.0.0')).toBeNull();
      expect(majorsBehind('1', 'latest')).toBeNull();
    });
  });

  describe('dependencies signal sync', () => {
    it('reads manifests from the repo and stores a summary plus the item list', async () => {
      mockRepoGet.mockResolvedValue({ data: { default_branch: 'main' } });
      mockGetTree.mockResolvedValue({ data: { tree: [{ path: 'package.json' }, { path: '.nvmrc' }, { path: 'gone/go.mod' }, { path: 'src/a.ts' }] } });
      mockGetContent.mockImplementation(async ({ path }: { path: string }) => {
        if (path === 'package.json') return { data: { content: b64(JSON.stringify({ dependencies: { hono: '^4.0.0' }, devDependencies: { vitest: '^1.6.0' } })) } };
        if (path === '.nvmrc') return { data: { content: b64('18\n') } };
        throw { status: 404 };
      });

      const res = await request('/api/repos/acme/a/signals/sync?kinds=dependencies', { method: 'POST' });

      expect((await res.json()).ok).toBe(true);
      const [stored] = await storage.signals.getRepoSignals('acme/a');
      expect(stored.data).toMatchObject({
        manifests: ['.nvmrc', 'package.json', 'gone/go.mod'],
        total: 2,
        ecosystems: { npm: 2 },
        runtimes: [{ name: 'node', version: '18', release: '18', eolDate: '2025-04-30' }],
      });
      expect(stored.data.items.map((i: any) => i.name)).toEqual(['hono', 'vitest']);
    });

    it('reads what runs from the Dockerfile and the workflows, next to what the manifest supports', async () => {
      mockRepoGet.mockResolvedValue({ data: { default_branch: 'main' } });
      mockGetTree.mockResolvedValue({ data: { tree: [{ path: 'package.json' }, { path: 'Dockerfile' }, { path: '.github/workflows/ci.yml' }, { path: '.github/workflows/gone.yml' }] } });
      mockGetContent.mockImplementation(async ({ path }: { path: string }) => {
        if (path === 'package.json') return { data: { content: b64(JSON.stringify({ engines: { node: '>=20' } })) } };
        if (path === 'Dockerfile') return { data: { content: b64('FROM node:26-alpine\nCMD ["node", "server.js"]\n') } };
        if (path === '.github/workflows/ci.yml') return { data: { content: b64('jobs:\n  test:\n    strategy:\n      matrix:\n        node: [24, 26]\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: ${{ matrix.node }}\n') } };
        throw { status: 404 };
      });

      await request('/api/repos/acme/a/signals/sync?kinds=dependencies', { method: 'POST' });

      const [stored] = await storage.signals.getRepoSignals('acme/a');
      expect(stored.data.manifests).toEqual(['package.json']);
      expect(stored.data.runtimes).toEqual([{
        name: 'node', version: '>=20', source: 'package.json', release: '20', newest: null, open: true, supports: '20+',
        runs: ['24', '26'], runsIn: ['Dockerfile', '.github/workflows/ci.yml'], eolDate: '2029-04-30', minEolDate: '2028-04-30',
      }]);
    });

    it('stores the Python package a repo publishes with the modules its tree holds', async () => {
      mockRepoGet.mockResolvedValue({ data: { default_branch: 'main' } });
      mockGetTree.mockResolvedValue({ data: { tree: [{ path: 'pyproject.toml' }, { path: 'acme_toolkit/__init__.py' }, { path: 'tests/__init__.py' }] } });
      mockGetContent.mockResolvedValue({ data: { content: b64('[project]\nname = "acme-toolkit-lib"\ndependencies = ["httpx>=0.27"]\n') } });

      await request('/api/repos/acme/a/signals/sync?kinds=dependencies', { method: 'POST' });

      const [stored] = await storage.signals.getRepoSignals('acme/a');
      expect(stored.data.provides).toEqual([{ ecosystem: 'pypi', name: 'acme-toolkit-lib', modules: ['acme_toolkit'] }]);
    });

    it('takes a list of pins next to a Python lockfile as written out of it: the project declares what its own manifest says', async () => {
      mockRepoGet.mockResolvedValue({ data: { default_branch: 'main' } });
      mockGetTree.mockResolvedValue({ data: { tree: ['pyproject.toml', 'poetry.lock', 'requirements.txt', 'requirements-dev.txt', 'docs/requirements.txt'].map((path) => ({ path })) } });
      const files: Record<string, string> = {
        'pyproject.toml': '[project]\nname = "api"\ndependencies = ["httpx>=0.27"]\n',
        'requirements.txt': 'anyio==4.6.0\nhttpx==0.27.2\n',
        // Not all pinned: chosen by hand. And one in a folder with no lockfile of its own.
        'requirements-dev.txt': 'pytest>=8\nruff==0.6.9\n',
        'docs/requirements.txt': 'sphinx==8.0.2\n',
      };
      mockGetContent.mockImplementation(async ({ path }: { path: string }) => {
        if (path in files) return { data: { content: b64(files[path]) } };
        throw { status: 404 };
      });

      await request('/api/repos/acme/a/signals/sync?kinds=dependencies', { method: 'POST' });

      const [stored] = await storage.signals.getRepoSignals('acme/a');
      expect(stored.data.manifests).toEqual(['pyproject.toml', 'requirements-dev.txt', 'docs/requirements.txt']);
      expect(stored.data.items.map((dependency: any) => dependency.name)).toEqual(['httpx', 'pytest', 'ruff', 'sphinx']);
    });

    it('stores an empty inventory for a repo without manifests', async () => {
      mockRepoGet.mockResolvedValue({ data: { default_branch: 'main' } });
      mockGetTree.mockResolvedValue({ data: { tree: [{ path: 'README.md' }] } });

      await request('/api/repos/acme/a/signals/sync?kinds=dependencies', { method: 'POST' });

      expect((await storage.signals.getRepoSignals('acme/a'))[0].data).toEqual({
        manifests: [], total: 0, ecosystems: {}, runtimes: [], provides: [], items: [],
      });
      expect(mockGetContent).not.toHaveBeenCalled();
    });
  });
});
