import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearRegistryCache, collectRegistry, lookupCandidates, notFromPackagist, summarizeNpm, summarizePackagist, summarizePypi,
} from '@back/lib/signals/registry';

const dep = (ecosystem: string, name: string, version = '^1.0.0'): any => ({ ecosystem, name, version, major: '1', scope: 'prod', manifest: 'package.json' });

describe('reading a registry answer', () => {
  it('takes the latest version, its date and its deprecation notice from npm', () => {
    expect(summarizeNpm({
      'dist-tags': { latest: '2.1.0', next: '3.0.0-rc.1' }, modified: '2026-05-01T10:00:00.000Z',
      versions: { '2.1.0': {}, '1.0.0': { deprecated: 'old' } },
    })).toEqual({ latest: '2.1.0', published_at: '2026-05-01T10:00:00.000Z', deprecated: null });
    expect(summarizeNpm({ 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { deprecated: 'Use other-pkg instead' } } }))
      .toEqual({ latest: '1.0.0', published_at: null, deprecated: 'Use other-pkg instead' });
    expect(summarizeNpm({})).toBeNull();
    expect(summarizeNpm(null)).toBeNull();
  });

  it('takes the latest version, its upload date and whether it is yanked or inactive from PyPI', () => {
    expect(summarizePypi({
      info: { version: '0.115.0', classifiers: ['Development Status :: 4 - Beta'] },
      urls: [{ upload_time_iso_8601: '2026-04-01T00:00:00Z' }, { upload_time_iso_8601: '2026-04-02T00:00:00Z' }],
    })).toEqual({ latest: '0.115.0', published_at: '2026-04-02T00:00:00Z', deprecated: null });
    expect(summarizePypi({ info: { version: '1.0', yanked: true, yanked_reason: 'broken wheel' }, urls: [] }))
      .toEqual({ latest: '1.0', published_at: null, deprecated: 'broken wheel' });
    expect(summarizePypi({ info: { version: '1.0', classifiers: ['Development Status :: 7 - Inactive'] } }).deprecated)
      .toBe('Marked inactive by its maintainers');
    expect(summarizePypi({ info: {} })).toBeNull();
  });

  it('takes the newest stable version, its date and whether it is abandoned from Packagist', () => {
    const doc = (...versions: object[]) => ({ minified: 'composer/2.0', packages: { 'acme/mailer': versions } });
    expect(summarizePackagist(doc(
      { version: 'v3.0.0-RC1', version_normalized: '3.0.0.0-RC1', time: '2026-06-01T00:00:00+00:00' },
      { version: '3.0.0-beta2', version_normalized: '3.0.0.0-beta2', time: '2026-05-01T00:00:00+00:00' },
      { version: 'v2.10.0', version_normalized: '2.10.0.0', time: '2026-04-01T00:00:00+00:00' },
      { version: 'v2.9.0', version_normalized: '2.9.0.0', time: '2026-04-20T00:00:00+00:00' },
    ))).toEqual({ latest: '2.10.0', published_at: '2026-04-01T00:00:00+00:00', deprecated: null });

    // A patch release is stable. The notice is written once, on the first version of the list.
    expect(summarizePackagist(doc(
      { version: '2.0.0-beta1', version_normalized: '2.0.0.0-beta1', abandoned: 'acme/post' },
      { version: '1.0.0-p1', version_normalized: '1.0.0.0-patch1' },
    ))).toEqual({ latest: '1.0.0-p1', published_at: null, deprecated: 'Abandoned by its maintainers, who suggest acme/post' });
    expect(summarizePackagist(doc({ version: '1.0.0', version_normalized: '1.0.0.0', abandoned: true }))!.deprecated).toBe('Abandoned by its maintainers');
    expect(summarizePackagist(doc({ version: '1.0.0', version_normalized: '1.0.0.0', abandoned: false }))!.deprecated).toBeNull();

    // Nothing stable yet: the newest there is.
    expect(summarizePackagist(doc({ version: '0.1.0-alpha2', version_normalized: '0.1.0.0-alpha2' }))!.latest).toBe('0.1.0-alpha2');
    expect(summarizePackagist(doc())).toBeNull();
    expect(summarizePackagist({})).toBeNull();
    expect(summarizePackagist(null)).toBeNull();
  });
});

describe('choosing what to ask about', () => {
  it('asks once per npm and PyPI package, leaving out private names and what does not come from a registry', () => {
    const { wanted, skipped } = lookupCandidates([
      dep('npm', 'react'), dep('npm', 'react', '^19.0.0'), dep('npm', '@acme/ui'), dep('npm', '@acme/auth'),
      dep('npm', 'local', 'workspace:*'), dep('npm', 'fork', 'github:me/fork'), dep('npm', 'cat', 'catalog:'),
      dep('pypi', 'PyYAML', '>=6'), dep('pypi', 'pyyaml', '>=6'), dep('pypi', 'mine', '@ git+https://example.com/mine.git'),
      dep('go', 'golang.org/x/net', 'v0.1.0'),
    ], ['@acme/*']);

    expect(wanted.map((d) => `${d.ecosystem}:${d.name}`)).toEqual(['npm:react', 'pypi:pyyaml']);
    expect(skipped).toBe(2);
  });

  it('asks about Composer packages by their vendor/name, whatever branch or range they are declared at', () => {
    const { wanted, skipped } = lookupCandidates([
      dep('composer', 'laravel/framework', '^10.0'), dep('composer', 'Laravel/Framework', '^11.0'),
      dep('composer', 'vendor/fork', 'dev-feature/new-api'), dep('composer', 'acme/internal-auth'),
    ], ['acme/*']);

    expect(wanted.map((d) => `${d.ecosystem}:${d.name}`)).toEqual(['composer:laravel/framework', 'composer:vendor/fork']);
    expect(skipped).toBe(1);
    // Composer names ignore case, and so do the patterns that keep them private.
    expect(lookupCandidates([dep('composer', 'acme/internal-auth')], ['Acme/*'])).toEqual({ wanted: [], skipped: 1 });
  });

  it('tells the Composer packages that come from a repository of the project', () => {
    const lock = JSON.stringify({
      packages: [
        { name: 'laravel/framework', version: 'v10.1.0', 'notification-url': 'https://packagist.org/downloads/' },
        { name: 'Acme/Auth', version: '1.0.0' },
        { name: 'acme/billing', version: '1.0.0', 'notification-url': 'https://repo.acme.test/downloads/' },
      ],
      'packages-dev': [{ name: 'phpunit/phpunit', version: '10.0.0', 'notification-url': 'https://packagist.org/downloads/' }],
    });
    const names = ['laravel/framework', 'phpunit/phpunit', 'acme/auth', 'acme/billing', 'acme/unlocked'];
    const left = (manifest: object, lockfile: string | null) => names.filter(notFromPackagist(JSON.stringify(manifest), lockfile));
    const own = { repositories: [{ type: 'vcs', url: 'https://example.com/auth.git' }] };

    // Without repositories of its own, Composer only takes packages from Packagist.
    expect(left({}, null)).toEqual([]);
    expect(left({ repositories: [] }, null)).toEqual([]);
    expect(left(own, lock)).toEqual(['acme/auth', 'acme/billing', 'acme/unlocked']);
    expect(left({ repositories: { auth: { type: 'path', url: '../auth' } } }, lock)).toEqual(['acme/auth', 'acme/billing', 'acme/unlocked']);
    // The lockfile is what says where each came from: without one that can be read, none is asked about.
    expect(left(own, null)).toEqual(names);
    expect(left(own, '{')).toEqual(names);
  });
});

describe('collectRegistry', () => {
  const manifest = JSON.stringify({
    dependencies: { react: '^18.2.0', '@acme/ui': '^1.0.0', '@scope/pkg': '^1.0.0', ghost: '^1.0.0' },
    devDependencies: { vitest: '^1.6.0' },
  });
  const ctx = (extra: Record<string, unknown> = {}): any => ({
    owner: 'acme', repo: 'web', policy: { checks: [], scorecard: false, vulnerabilities: false, registry: true, privatePackages: ['@acme/*'] },
    tree: async () => ['package.json', 'requirements.txt', 'src/index.ts'],
    readFile: async (path: string) => (path === 'package.json' ? manifest : path === 'requirements.txt' ? 'fastapi>=0.110\n' : null),
    ...extra,
  });
  const json = (body: unknown) => new Response(JSON.stringify(body));
  let fetcher: ReturnType<typeof vi.fn>;

  const registries = async (input: string) => {
    const url = String(input);
    if (url.endsWith('/react')) return json({ 'dist-tags': { latest: '19.1.0' }, modified: '2026-06-01T00:00:00.000Z', versions: { '19.1.0': {} } });
    if (url.endsWith('/vitest')) return json({ 'dist-tags': { latest: '4.0.0' }, versions: { '4.0.0': { deprecated: 'moved' } } });
    if (url.endsWith('/@scope%2Fpkg')) return json({ 'dist-tags': { latest: '1.2.0' }, versions: {} });
    if (url.endsWith('/pypi/fastapi/json')) return json({ info: { version: '0.115.0' }, urls: [] });
    return new Response('not found', { status: 404 });
  };

  beforeEach(() => {
    clearRegistryCache();
    fetcher = vi.fn(registries);
    vi.stubGlobal('fetch', fetcher);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks nothing unless the policy turns it on', async () => {
    expect(await collectRegistry(ctx({ policy: { checks: [], scorecard: false, vulnerabilities: false } }))).toEqual({ enabled: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('stores the latest version of each declared package, and never asks about private ones', async () => {
    const data: any = await collectRegistry(ctx());

    expect(data).toMatchObject({ enabled: true, checked: 5, found: 4, unknown: 1, failed: 0, skipped_private: 1, deprecated: 1, truncated: false });
    expect(data.items).toEqual([
      { ecosystem: 'npm', name: 'react', latest: '19.1.0', published_at: '2026-06-01T00:00:00.000Z', deprecated: null },
      { ecosystem: 'npm', name: '@scope/pkg', latest: '1.2.0', published_at: null, deprecated: null },
      { ecosystem: 'npm', name: 'vitest', latest: '4.0.0', published_at: null, deprecated: 'moved' },
      { ecosystem: 'pypi', name: 'fastapi', latest: '0.115.0', published_at: null, deprecated: null },
    ]);
    const asked = fetcher.mock.calls.map((call) => String(call[0]));
    expect(asked.some((url) => url.includes('acme'))).toBe(false);
    expect(asked).toContain('https://registry.npmjs.org/@scope%2Fpkg');
  });

  it('asks about a package once, however many repos declare it', async () => {
    await collectRegistry(ctx());
    const first = fetcher.mock.calls.length;
    await collectRegistry(ctx({ repo: 'other' }));
    expect(fetcher.mock.calls.length).toBe(first);
  });

  it('keeps what answered when one lookup fails, and fails when none does', async () => {
    fetcher.mockImplementation(async (input: string) => (String(input).endsWith('/react') ? new Response('boom', { status: 500 }) : registries(input)));
    expect(await collectRegistry(ctx())).toMatchObject({ found: 3, failed: 1 });

    clearRegistryCache();
    fetcher.mockImplementation(async () => new Response('boom', { status: 500 }));
    await expect(collectRegistry(ctx())).rejects.toThrow('could not be reached');
  });

  it('asks Packagist about Composer packages, but not about the ones of a repository of the project', async () => {
    fetcher.mockImplementation(async (input: string) => (String(input).endsWith('/laravel/framework.json')
      ? json({ packages: { 'laravel/framework': [{ version: 'v13.2.0', version_normalized: '13.2.0.0', time: '2026-06-01T00:00:00+00:00' }] } })
      : new Response('not found', { status: 404 })));
    const files: Record<string, string> = {
      'api/composer.json': JSON.stringify({
        repositories: [{ type: 'vcs', url: 'https://example.com/auth.git' }],
        require: { php: '^8.2', 'ext-json': '*', 'laravel/framework': '^10.0', 'internal/auth': '^1.0' },
      }),
      'api/composer.lock': JSON.stringify({ packages: [
        { name: 'laravel/framework', version: 'v10.1.0', 'notification-url': 'https://packagist.org/downloads/' },
        { name: 'internal/auth', version: '1.0.0' },
      ] }),
    };
    const data: any = await collectRegistry(ctx({ tree: async () => Object.keys(files), readFile: async (path: string) => files[path] ?? null }));

    expect(data).toMatchObject({ checked: 1, found: 1, unknown: 0 });
    expect(data.items).toEqual([{ ecosystem: 'composer', name: 'laravel/framework', latest: '13.2.0', published_at: '2026-06-01T00:00:00+00:00', deprecated: null }]);
    expect(fetcher.mock.calls.map((call) => String(call[0]))).toEqual(['https://repo.packagist.org/p2/laravel/framework.json']);
  });

  it('stores an empty answer for a repo that declares nothing', async () => {
    expect(await collectRegistry(ctx({ tree: async () => ['README.md'] }))).toMatchObject({ enabled: true, checked: 0, found: 0, items: [] });
  });
});
