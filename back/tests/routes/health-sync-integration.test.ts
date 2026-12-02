import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockEnv } from '../helpers';

// Mock @octokit/rest at the Octokit level — real analyzers will run
const mockGetContent = vi.fn();
const mockGetReadme = vi.fn();
const mockGet = vi.fn();
const mockGetTree = vi.fn();

vi.mock('@octokit/rest', () => ({
  Octokit: vi.fn().mockImplementation(function () { return {
    repos: {
      getContent: mockGetContent,
      getReadme: mockGetReadme,
      get: mockGet,
    },
    git: {
      getTree: mockGetTree,
    },
  }; }),
}));

// Mock only DB client
const mockQuery = vi.fn();
const mockQueryOne = vi.fn();
vi.mock('@back/infrastructure/storage/sql/neon', () => ({
  query: (...args: any[]) => mockQuery(...args),
  queryOne: (...args: any[]) => mockQueryOne(...args),
  getDb: vi.fn(() => Object.assign(vi.fn(), { transaction: vi.fn() })),
}));

import app from '@back/index';

function request(path: string, options?: RequestInit) {
  const headers = new Headers(options?.headers);
  headers.set('Authorization', `Bearer ${mockEnv.API_KEY}`);
  return app.request(path, { ...options, headers }, mockEnv);
}

function mockRepoGet(language = 'TypeScript') {
  mockGet.mockResolvedValue({
    data: {
      size: 1024, default_branch: 'main', topics: [], license: null,
      homepage: null, fork: false, parent: null, has_issues: true,
      has_projects: true, has_wiki: true, has_pages: false,
      has_discussions: false, subscribers_count: 1, is_template: false,
      language, stargazers_count: 0, forks_count: 0, watchers_count: 0,
      open_issues_count: 0, private: false, archived: false,
      pushed_at: null, created_at: null, updated_at: null,
      description: null, has_discussions: false,
    },
  });
}

describe('health sync integration (real analyzers pipeline)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function mockReadmeContent(content: string) {
    const encoded = Buffer.from(content).toString('base64');
    mockGetContent.mockImplementation(async ({ path }: { path: string }) => {
      if (path === 'README.md') return { data: { content: encoded } };
      throw Object.assign(new Error('Not Found'), { status: 404 });
    });
  }

  it('reads the README through the contents API and grades it by its sections', async () => {
    mockQueryOne.mockResolvedValue({ language: 'TypeScript' });
    mockQuery.mockResolvedValue([]);

    mockRepoGet();
    mockGetTree.mockResolvedValue({ data: { tree: [{ path: 'src/index.ts' }, { path: 'README.md' }, { path: 'LICENSE' }] } });
    mockReadmeContent([
      '# Project',
      '![CI](https://img.shields.io/badge/ci-passing-green)',
      'A tool that does one thing well.',
      '## Instalación', 'npm install', '## Uso', 'npx project', '## Contributing', 'PRs welcome.',
    ].join('\n'));

    const res = await request('/api/repos/owner/repo/health/sync', { method: 'POST' });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.health.hasReadme).toBe(true);
    expect(body.health.readmeLines).toBe(9);
    expect(body.health.docsQuality).toBe('excellent');
    expect(body.health.docsMissing).toEqual(['docs', 'toc']);
  });

  it('grades a long README without install or usage sections as needs_work', async () => {
    mockQueryOne.mockResolvedValue({ language: 'Python' });
    mockQuery.mockResolvedValue([]);

    mockRepoGet('Python');
    mockGetTree.mockResolvedValue({ data: { tree: [{ path: 'main.py' }, { path: 'README.md' }] } });
    mockReadmeContent(['# Project', ...Array.from({ length: 400 }, (_, i) => `Line ${i + 1}`)].join('\n'));

    const res = await request('/api/repos/owner/repo/health/sync', { method: 'POST' });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.health.readmeLines).toBe(401);
    expect(body.health.docsQuality).toBe('needs_work');
    expect(body.health.docsMissing).toEqual(expect.arrayContaining(['install', 'usage', 'license']));
  });

  it('propagates rate limit errors with correct status code', async () => {
    mockQueryOne.mockResolvedValue({ language: 'TypeScript' });

    // repos.get succeeds but getTree hits rate limit
    mockRepoGet();
    const error: any = new Error('API rate limit exceeded');
    error.status = 403;
    mockGetTree.mockRejectedValue(error);

    const res = await request('/api/repos/owner/repo/health/sync', { method: 'POST' });
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.error).toContain('rate limit');
    // DB update should NOT have been called — no false data saved
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('propagates 401 auth errors with correct status code', async () => {
    mockQueryOne.mockResolvedValue({ language: 'TypeScript' });
    const error: any = new Error('Bad credentials');
    error.status = 401;
    mockGet.mockRejectedValue(error);

    const res = await request('/api/repos/owner/repo/health/sync', { method: 'POST' });
    expect(res.status).toBe(401);
    expect((await res.json()).error).toContain('Bad credentials');
  });
});
