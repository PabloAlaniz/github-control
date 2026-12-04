import type { AppConfig } from '../../config';
import { getOctokit } from './client';
import { getRepoReadme } from './repos';
import { detectAllTestingMetadata, isCodeFile, isExcludedPath } from './detection';

/**
 * Check health metrics for a repository
 * 
 * Analyzes repo structure to determine presence of:
 * - README (and line count)
 * - CI/CD workflows (.github/workflows/)
 * - Tests (by directory and file patterns)
 * - Gitignore file
 * - Roadmap (docs/roadmap.md)
 * - Documentation files count
 * - Testing metadata (frameworks, config files)
 * 
 * @param env - Cloudflare Worker environment with GitHub token
 * @param owner - Repository owner
 * @param repo - Repository name
 * @returns Object with health indicators (hasReadme, hasCi, hasTests, etc.)
 */
export async function checkRepoHealth(env: AppConfig, owner: string, repo: string) {
  const octokit = getOctokit(env);

  const { data: repoData } = await octokit.repos.get({ owner, repo });
  const { data: treeData } = await octokit.git.getTree({
    owner, repo, tree_sha: repoData.default_branch, recursive: 'true',
  });
  const paths = treeData.tree.map(item => item.path || '');

  let hasReadme = false;
  let readmeLines = 0;
  const readme = await getRepoReadme(env, owner, repo);
  if (readme) {
    readmeLines = readme.content.split('\n').length;
    hasReadme = readmeLines > 0;
  }

  const hasCi = paths.some(p => p.startsWith('.github/workflows/'));

  const testDirPrefixes = ['test/', 'tests/', 'spec/', '__tests__/', 'src/test/', 'src/tests/'];
  const testFilePatterns = [/\.test\.[jt]sx?$/, /\.spec\.[jt]sx?$/, /_test\.go$/];
  const hasTests = testDirPrefixes.some(prefix => paths.some(p => p.startsWith(prefix))) ||
    paths.some(p => testFilePatterns.some(pat => pat.test(p))) ||
    paths.some(p => p.includes('/__tests__/'));

  const hasGitignore = paths.includes('.gitignore');
  const hasRoadmap = paths.includes('docs/roadmap.md');
  const docsFileCount = paths.filter(p => p.startsWith('docs/') && p.endsWith('.md')).length;

  const testing = detectAllTestingMetadata(paths, repoData.language);

  return { hasReadme, readmeLines, hasCi, hasTests, hasGitignore, hasRoadmap, docsFileCount, ...testing };
}

/**
 * Get the Git tree of code files in a repository
 * 
 * Filters the tree to include only:
 * - Blobs (files, not directories)
 * - Code files (based on extension)
 * - Non-excluded paths (e.g., not in node_modules, dist, etc.)
 * 
 * @param env - Cloudflare Worker environment with GitHub token
 * @param owner - Repository owner
 * @param repo - Repository name
 * @returns Array of tree items (code files only)
 */
export async function getRepoTree(env: AppConfig, owner: string, repo: string) {
  const octokit = getOctokit(env);
  const { data: repoData } = await octokit.repos.get({ owner, repo });
  const { data } = await octokit.git.getTree({
    owner, repo, tree_sha: repoData.default_branch, recursive: 'true',
  });

  return data.tree.filter(item =>
    item.type === 'blob' && isCodeFile(item.path || '') && !isExcludedPath(item.path || '')
  );
}
