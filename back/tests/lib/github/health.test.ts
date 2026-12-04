import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockEnv } from '../../helpers';

const mockGetContent = vi.fn();
const mockGetReadme = vi.fn();
const mockRepoGet = vi.fn();
const mockGetTree = vi.fn();

vi.mock('@octokit/rest', () => ({
  Octokit: vi.fn().mockImplementation(function () { return {
    repos: {
      getContent: mockGetContent,
      getReadme: mockGetReadme,
      get: mockRepoGet,
    },
    git: {
      getTree: mockGetTree,
    },
  }; }),
}));

import { getRepoTree } from '@back/lib/github/health';

function b64(str: string): string {
  return Buffer.from(str).toString('base64');
}

describe('github/health', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRepoGet.mockResolvedValue({ data: { default_branch: 'main' } });
    mockGetTree.mockResolvedValue({ data: { tree: [] } });
  });

  describe('getRepoTree', () => {
    it('filters to code files excluding node_modules', async () => {
      mockGetTree.mockResolvedValue({
        data: {
          tree: [
            { path: 'src/index.ts', type: 'blob' },
            { path: 'node_modules/pkg/index.js', type: 'blob' },
            { path: 'src/utils', type: 'tree' },
            { path: 'README.md', type: 'blob' },
          ],
        },
      });

      const result = await getRepoTree(mockEnv as any, 'owner', 'repo');

      const paths = result.map(f => f.path);
      expect(paths).toContain('src/index.ts');
      expect(paths).not.toContain('node_modules/pkg/index.js');
      expect(paths).not.toContain('src/utils'); // tree, not blob
    });
  });

});
