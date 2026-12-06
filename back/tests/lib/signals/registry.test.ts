import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearRegistryCache, collectRegistry, lookupCandidates, summarizeNpm, summarizePypi,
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

  it('stores an empty answer for a repo that declares nothing', async () => {
    expect(await collectRegistry(ctx({ tree: async () => ['README.md'] }))).toMatchObject({ enabled: true, checked: 0, found: 0, items: [] });
  });
});
