import type { AppConfig } from '../../config';
import { getOctokit } from './client';

/**
 * Get the authenticated GitHub user
 * @param env - Cloudflare Worker environment with GitHub token
 * @returns GitHub user object with login, id, avatar_url, etc.
 */
export async function getAuthenticatedUser(env: AppConfig) {
  const octokit = getOctokit(env);
  const { data } = await octokit.users.getAuthenticated();
  return data;
}

const viewerLogins = new Map<string, Promise<string | null>>();

/**
 * The login the token belongs to: who "me" is in the inbox. Asked once per
 * token and process. Null when GitHub cannot be asked.
 */
export function getViewerLogin(env: AppConfig): Promise<string | null> {
  if (env.VIEWER_LOGIN) return Promise.resolve(env.VIEWER_LOGIN);
  let cached = viewerLogins.get(env.GITHUB_TOKEN);
  if (!cached) {
    cached = getAuthenticatedUser(env).then((user) => user.login, () => {
      viewerLogins.delete(env.GITHUB_TOKEN); // do not remember a failure
      return null;
    });
    viewerLogins.set(env.GITHUB_TOKEN, cached);
  }
  return cached;
}

/** Organizations to sync in addition to the authenticated user's repos (GITHUB_ORGS). */
export function configuredOrgs(env: AppConfig): string[] {
  return (env.GITHUB_ORGS ?? '').split(',').map((org) => org.trim()).filter(Boolean);
}

/** Accounts whose repos are left out of the sync (GITHUB_EXCLUDED_OWNERS). */
export function excludedOwners(env: AppConfig): string[] {
  return (env.GITHUB_EXCLUDED_OWNERS ?? '').split(',').map((owner) => owner.trim()).filter(Boolean);
}

/** An account the token can see repos of. */
export interface RepoOwner {
  login: string;
  type: 'User' | 'Organization';
  /** How many repos of this account the token can see. */
  repos: number;
}

/**
 * Every repo the token can see, before any exclusion: the user's own, the ones
 * they collaborate on, their organizations', and the organizations listed in
 * GITHUB_ORGS. Deduplicated by full_name, since a repo can come by two paths.
 */
async function listVisibleRepos(env: AppConfig): Promise<any[]> {
  const octokit = getOctokit(env);
  const repos: any[] = [];
  const seenRepos = new Set<string>();

  for await (const response of octokit.paginate.iterator(
    octokit.repos.listForAuthenticatedUser,
    { per_page: 100, sort: 'updated' }
  )) {
    for (const repo of response.data) {
      if (!seenRepos.has(repo.full_name)) {
        seenRepos.add(repo.full_name);
        repos.push(repo);
      }
    }
  }

  for (const org of configuredOrgs(env)) {
    try {
      for await (const response of octokit.paginate.iterator(
        octokit.repos.listForOrg,
        { org, per_page: 100, sort: 'updated' }
      )) {
        for (const repo of response.data) {
          if (!seenRepos.has(repo.full_name)) {
            seenRepos.add(repo.full_name);
            repos.push(repo);
          }
        }
      }
    } catch (error: any) {
      console.warn(`Failed to fetch repos for org ${org}: ${error.message}`);
    }
  }

  return repos;
}

/**
 * The accounts the token can see repos of, with how many each has. Ignores
 * GITHUB_EXCLUDED_OWNERS: this is the list the exclusion is chosen from.
 * The token's own account comes first when `viewer` is given, then by name.
 */
export async function listOwners(env: AppConfig, viewer?: string | null): Promise<RepoOwner[]> {
  const owners = new Map<string, RepoOwner>();
  for (const repo of await listVisibleRepos(env)) {
    const login: string = repo.owner.login;
    const owner = owners.get(login.toLowerCase());
    if (owner) owner.repos += 1;
    else owners.set(login.toLowerCase(), { login, type: repo.owner.type === 'Organization' ? 'Organization' : 'User', repos: 1 });
  }
  const isViewer = (owner: RepoOwner) => !!viewer && owner.login.toLowerCase() === viewer.toLowerCase();
  return [...owners.values()].sort((a, b) => (
    Number(isViewer(b)) - Number(isViewer(a)) || a.login.localeCompare(b.login, 'en', { sensitivity: 'base' })
  ));
}

/**
 * Fetch all repositories for the authenticated user and configured organizations
 *
 * This function combines repos from:
 * - User's own repositories
 * - Repos where user is a collaborator
 * - Repos from the organizations the user belongs to
 * - Repos from the organizations listed in GITHUB_ORGS
 *
 * and leaves out the accounts listed in GITHUB_EXCLUDED_OWNERS.
 *
 * @param env - Cloudflare Worker environment with GitHub token
 * @returns Array of repository objects with metrics (stars, forks, issues, etc.)
 */
export async function getReposWithMetrics(env: AppConfig) {
  const excluded = new Set(excludedOwners(env).map((owner) => owner.toLowerCase()));
  const repos = (await listVisibleRepos(env)).filter((repo) => !excluded.has(repo.owner.login.toLowerCase()));

  return repos.map(repo => ({
    full_name: repo.full_name,
    owner: repo.owner.login,
    name: repo.name,
    description: repo.description,
    is_private: repo.private,
    is_archived: repo.archived,
    language: repo.language,
    default_branch: repo.default_branch,
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    watchers: repo.watchers_count,
    open_issues: repo.open_issues_count,
    last_commit_at: repo.pushed_at,
    repo_created_at: repo.created_at,
    repo_updated_at: repo.updated_at,
    repo_size_kb: repo.size,
    topics: repo.topics || [],
    license_key: repo.license?.key || null,
    license_name: repo.license?.name || null,
    homepage: repo.homepage || null,
    is_fork: repo.fork || false,
    parent_repo: repo.parent?.full_name || null,
    has_issues: repo.has_issues,
    has_projects: repo.has_projects,
    has_wiki: repo.has_wiki,
    has_pages: repo.has_pages,
    has_discussions: repo.has_discussions,
    subscribers_count: repo.subscribers_count || 0,
    is_template: repo.is_template || false,
  }));
}

/**
 * Get detailed information about a specific repository
 * @param env - Cloudflare Worker environment with GitHub token
 * @param owner - Repository owner (user or organization)
 * @param repo - Repository name
 * @returns Full repository object from GitHub API
 */
export async function getRepoDetails(env: AppConfig, owner: string, repo: string) {
  const octokit = getOctokit(env);
  const { data } = await octokit.repos.get({ owner, repo });
  return data;
}

/**
 * Fetch the README file content from a repository
 * @param env - Cloudflare Worker environment with GitHub token
 * @param owner - Repository owner (user or organization)
 * @param repo - Repository name
 * @returns Object with README content (decoded from base64) and SHA, or null if not found
 */
/** Decodes GitHub's base64 file content as UTF-8 (atob alone mangles non-ASCII). */
export function decodeBase64Utf8(content: string): string {
  const binary = atob(content.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(binary, ch => ch.charCodeAt(0)));
}

/** Reads one file's text through the contents API; null if missing or not a file. */
export async function readRepoFile(
  octokit: ReturnType<typeof getOctokit>, owner: string, repo: string, path: string, ref?: string,
): Promise<string | null> {
  try {
    const { data } = await octokit.repos.getContent({ owner, repo, path, ...(ref ? { ref } : {}) });
    if (Array.isArray(data) || !('content' in data) || !data.content) return null;
    return decodeBase64Utf8(data.content);
  } catch (e: any) {
    if (e.status === 404) return null;
    throw e;
  }
}

export async function getRepoReadme(env: AppConfig, owner: string, repo: string) {
  const octokit = getOctokit(env);
  try {
    const { data } = await octokit.repos.getReadme({ owner, repo });
    if (!data.content) return null;
    const content = decodeBase64Utf8(data.content);
    return { content, sha: data.sha };
  } catch (e: any) {
    if (e.status === 404) return null;
    throw e;
  }
}

/**
 * Archive a repository on GitHub
 * @param env - Cloudflare Worker environment with GitHub token
 * @param owner - Repository owner (user or organization)
 * @param repo - Repository name
 */
export async function archiveRepo(env: AppConfig, owner: string, repo: string) {
  const octokit = getOctokit(env);
  await octokit.repos.update({ owner, repo, archived: true });
}

/**
 * Get all open pull requests authored by the authenticated user
 * @param env - Cloudflare Worker environment with GitHub token
 * @returns Array of PR objects (max 100)
 */
export async function getAllOpenPRs(env: AppConfig) {
  const octokit = getOctokit(env);
  const { data } = await octokit.search.issuesAndPullRequests({
    q: 'is:pr is:open author:@me',
    per_page: 100,
  });
  return data.items;
}
