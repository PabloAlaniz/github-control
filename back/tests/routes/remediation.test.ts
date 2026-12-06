import { describe, it, expect, vi, beforeEach } from 'vitest';
import { memoryEnv, mockEnv, repoRecord } from '../helpers';

vi.mock('@back/lib/github', () => ({
  getReposWithMetrics: vi.fn(), getRepoDetails: vi.fn(), getRepoReadme: vi.fn().mockResolvedValue(null),
  archiveRepo: vi.fn(), checkRepoHealth: vi.fn(),
}));

const gh = {
  repoGet: vi.fn(), getTree: vi.fn(), pullsList: vi.fn(), pullsCreate: vi.fn(),
  getRef: vi.fn(), createRef: vi.fn(), putFile: vi.fn(),
};
vi.mock('@back/lib/github/client', () => ({
  getOctokit: () => ({
    repos: { get: gh.repoGet, createOrUpdateFileContents: gh.putFile, getContent: vi.fn().mockRejectedValue({ status: 404 }) },
    git: { getTree: gh.getTree, getRef: gh.getRef, createRef: gh.createRef },
    pulls: { list: gh.pullsList, create: gh.pullsCreate },
    issues: { listForRepo: vi.fn().mockResolvedValue({ data: [] }) },
    paginate: vi.fn().mockResolvedValue([]),
    graphql: vi.fn().mockResolvedValue(null),
  }),
}));

import app from '@back/index';
import type { Storage } from '@back/application/ports/storage';

let env: any;
let storage: Storage;

const call = (method: string, path: string, body?: unknown) => app.request(`/api/remediation${path}`, {
  method,
  headers: { Authorization: `Bearer ${mockEnv.API_KEY}`, 'Content-Type': 'application/json' },
  ...(body !== undefined && { body: JSON.stringify(body) }),
}, env);

const standards = (security: boolean | null, applicable = true) =>
  ({ checks: [{ key: 'security', label: 'Security policy', passed: security, applicable, hint: '' }], passed: 0, total: 1 });

const decode = (base64: string) => new TextDecoder().decode(Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)));

beforeEach(async () => {
  vi.clearAllMocks();
  ({ env, storage } = memoryEnv());
  await storage.repos.refreshFromGitHub([repoRecord('acme/api'), repoRecord('acme/web'), repoRecord('acme/lib'), repoRecord('acme/new')]);
  await storage.signals.upsertSignal('acme/api', 'standards', standards(false));
  await storage.signals.upsertSignal('acme/web', 'standards', standards(true));
  await storage.signals.upsertSignal('acme/lib', 'standards', standards(false, false));

  gh.repoGet.mockResolvedValue({ data: { default_branch: 'main', private: false, archived: false, license: null } });
  gh.getTree.mockResolvedValue({ data: { tree: [{ path: 'README.md' }] } });
  gh.pullsList.mockResolvedValue({ data: [] });
  gh.getRef.mockImplementation(async ({ ref }: { ref: string }) => {
    if (ref === 'heads/main') return { data: { object: { sha: 'base-sha' } } };
    throw Object.assign(new Error('Not Found'), { status: 404 });
  });
  gh.createRef.mockResolvedValue({});
  gh.putFile.mockResolvedValue({});
  gh.pullsCreate.mockResolvedValue({ data: { number: 7, html_url: 'https://github.com/acme/api/pull/7' } });
});

describe('GET /api/remediation', () => {
  it('lists the checks with a template and how many repos lack each file', async () => {
    const body = await (await call('GET', '')).json() as any;
    expect(body.checks).toEqual(expect.arrayContaining([
      { id: 'security', label: 'Security policy', path: 'SECURITY.md', missing: 1 },
      { id: 'contributing', label: 'Contributing guide', path: 'CONTRIBUTING.md', missing: 0 },
    ]));
  });
});

describe('POST /api/remediation/plan', () => {
  it('says which repos lack the file, with the file each would get, without calling GitHub', async () => {
    const res = await call('POST', '/plan', { check: 'security' });
    const body = await res.json() as any;

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ check: 'security', path: 'SECURITY.md', branch: 'github-control/add-security', title: 'Add SECURITY.md' });
    expect(body.repos.map((r: any) => [r.repo, r.state])).toEqual([
      ['acme/api', 'missing'], ['acme/new', null], ['acme/web', 'passing'], ['acme/lib', 'not_applicable'],
    ]);
    expect(body.repos[0].content).toContain('https://github.com/acme/api/security/advisories/new');
    expect(body.repos[1].content).toBeUndefined();
    expect(gh.repoGet).not.toHaveBeenCalled();
  });

  it('answers 404 for a check without a template', async () => {
    const res = await call('POST', '/plan', { check: 'codeowners' });
    expect(res.status).toBe(404);
    expect((await res.json() as any).error).toMatch(/No template for the check "codeowners"/);
  });

  it('uses the templates of the policy', async () => {
    env.POLICY = 'templates: { codeowners: { path: .github/CODEOWNERS, content: "* @{{owner}}" } }';
    await storage.signals.upsertSignal('acme/api', 'standards', {
      checks: [{ key: 'codeowners', label: 'CODEOWNERS', passed: false, applicable: true, hint: '' }], passed: 0, total: 1,
    });
    const body = await (await call('POST', '/plan', { check: 'codeowners', repos: ['acme/api'] })).json() as any;
    expect(body.repos).toEqual([{ repo: 'acme/api', state: 'missing', content: '* @acme' }]);
  });
});

describe('POST /api/remediation/apply', () => {
  const created = async () =>
    (await storage.activity.listActivities({ limit: 50, offset: 0 })).filter((a: any) => a.action === 'repo.remediation_pr');

  it('opens a pull request with the file on a new branch from the default one, and logs it', async () => {
    const res = await call('POST', '/apply', { check: 'security', repos: ['acme/api'] });
    const body = await res.json() as any;

    expect(res.status).toBe(200);
    expect(body).toEqual({ created: 1, skipped: 0, results: [{ repo: 'acme/api', created: true, number: 7, url: 'https://github.com/acme/api/pull/7' }] });
    expect(gh.createRef).toHaveBeenCalledWith({ owner: 'acme', repo: 'api', ref: 'refs/heads/github-control/add-security', sha: 'base-sha' });
    const put = gh.putFile.mock.calls[0][0];
    expect(put).toMatchObject({ owner: 'acme', repo: 'api', branch: 'github-control/add-security', path: 'SECURITY.md' });
    expect(decode(put.content)).toContain('https://github.com/acme/api/security/advisories/new');
    expect(gh.pullsCreate).toHaveBeenCalledWith(expect.objectContaining({ base: 'main', head: 'github-control/add-security', title: 'Add SECURITY.md' }));
    expect(await created()).toEqual([expect.objectContaining({ entity_id: 'acme/api', new_value: '#7', metadata: expect.objectContaining({ check: 'security', number: 7 }) })]);
  });

  it.each([
    ['the file is there by now', () => gh.getTree.mockResolvedValue({ data: { tree: [{ path: '.github/SECURITY.md' }] } }), { reason: 'present' }],
    ['the repo is archived', () => gh.repoGet.mockResolvedValue({ data: { default_branch: 'main', archived: true } }), { reason: 'archived' }],
    ['the repo is private (the check does not apply)', () => gh.repoGet.mockResolvedValue({ data: { default_branch: 'main', private: true } }), { reason: 'not_applicable' }],
    ['the repo is empty', () => gh.getTree.mockRejectedValue({ status: 409 }), { reason: 'empty' }],
    ['a pull request from an earlier run is open', () => gh.pullsList.mockResolvedValue({ data: [{ number: 3, html_url: 'u' }] }), { reason: 'pr_open', number: 3, url: 'u' }],
    ['the branch is left from a closed pull request', () => gh.getRef.mockResolvedValue({ data: { object: { sha: 'x' } } }), { reason: 'branch_exists' }],
  ])('writes nothing when %s', async (_label, arrange, expected) => {
    arrange();
    const body = await (await call('POST', '/apply', { check: 'security', repos: ['acme/api'] })).json() as any;

    expect(body.results).toEqual([{ repo: 'acme/api', created: false, ...expected }]);
    expect(gh.createRef).not.toHaveBeenCalled();
    expect(gh.putFile).not.toHaveBeenCalled();
    expect(gh.pullsCreate).not.toHaveBeenCalled();
    expect(await created()).toEqual([]);
  });

  it('goes on with the other repos when one fails', async () => {
    gh.putFile.mockRejectedValueOnce(Object.assign(new Error('Resource not accessible by integration'), { status: 403 }));
    const body = await (await call('POST', '/apply', { check: 'security', repos: ['acme/api', 'acme/new'] })).json() as any;

    expect(body.results).toEqual([
      { repo: 'acme/api', created: false, reason: 'error', error: 'Resource not accessible by integration' },
      expect.objectContaining({ repo: 'acme/new', created: true }),
    ]);
  });

  it('refuses repos the dashboard does not track', async () => {
    const res = await call('POST', '/apply', { check: 'security', repos: ['other/repo'] });
    expect(res.status).toBe(400);
    expect(gh.repoGet).not.toHaveBeenCalled();
  });

  it('is not available in a demo, while the dry run is', async () => {
    env.DEMO = 'true';
    expect((await call('POST', '/apply', { check: 'security', repos: ['acme/api'] })).status).toBe(403);
    expect((await call('POST', '/plan', { check: 'security' })).status).toBe(200);
  });
});
