/**
 * Commit and pull request history of a repo, one page per call, through
 * GitHub's GraphQL API: a page of the default branch's history carries line
 * counts and the pull request of every commit, which REST would need a call
 * per commit for.
 */
import type { CommitRecord, PullRequestRecord, PullRequestState } from '../../application/ports/storage';

/** `octokit.graphql`, or anything that answers the same way (tests). */
export type GraphqlFn = (query: string, variables: Record<string, unknown>) => Promise<any>;

export interface Page<T> {
  items: T[];
  endCursor: string | null;
  hasNextPage: boolean;
}

/** Long texts are cut: only trailers and markers are read from them. */
const MAX_TEXT = 4000;
const cut = (text: string | null | undefined, max = MAX_TEXT) => (text ? text.slice(0, max) : text ?? null);

const BOT_NAME = /\[bot\]$/i;

export const COMMITS_PAGE_SIZE = 50;
export const PULLS_PAGE_SIZE = 50;

const COMMITS_QUERY = `query($owner: String!, $repo: String!, $since: GitTimestamp, $after: String, $size: Int!) {
  repository(owner: $owner, name: $repo) {
    defaultBranchRef {
      target {
        ... on Commit {
          history(first: $size, since: $since, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              oid committedDate additions deletions message
              author { name user { login } }
              associatedPullRequests(first: 1) {
                nodes { number headRefName title body mergedBy { login } }
              }
            }
          }
        }
      }
    }
  }
}`;

/** One page of the default branch's history, newest first. An empty repo has no pages. */
export async function fetchCommitPage(
  graphql: GraphqlFn, owner: string, repo: string, options: { since: string; after?: string | null; size?: number },
): Promise<Page<CommitRecord>> {
  const data = await graphql(COMMITS_QUERY, {
    owner, repo, since: options.since, after: options.after ?? null, size: options.size ?? COMMITS_PAGE_SIZE,
  });
  const history = data?.repository?.defaultBranchRef?.target?.history;
  if (!history) return { items: [], endCursor: null, hasNextPage: false };

  const fullName = `${owner}/${repo}`;
  const items: CommitRecord[] = (history.nodes ?? []).map((node: any): CommitRecord => {
    const pull = node.associatedPullRequests?.nodes?.[0] ?? null;
    const name: string | null = node.author?.name ?? null;
    const login: string | null = node.author?.user?.login ?? null;
    return {
      full_name: fullName,
      sha: node.oid,
      committed_at: new Date(node.committedDate).toISOString(),
      additions: node.additions ?? 0,
      deletions: node.deletions ?? 0,
      author_login: login,
      author_name: name,
      author_is_bot: BOT_NAME.test(name ?? '') || BOT_NAME.test(login ?? ''),
      message: cut(node.message) ?? '',
      pr_number: pull?.number ?? null,
      branch: pull?.headRefName ?? null,
      pr_text: pull ? cut(`${pull.title ?? ''}\n\n${pull.body ?? ''}`) : null,
      merged_by: pull?.mergedBy?.login ?? null,
    };
  });
  return { items, endCursor: history.pageInfo?.endCursor ?? null, hasNextPage: !!history.pageInfo?.hasNextPage };
}

const PULLS_QUERY = `query($owner: String!, $repo: String!, $after: String, $size: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequests(first: $size, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number state headRefName title body createdAt mergedAt closedAt updatedAt additions deletions
        author { __typename login }
        commits(last: 20) { nodes { commit { message } } }
      }
    }
  }
}`;

const STATES: Record<string, PullRequestState> = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' };

/** One page of the repo's pull requests, most recently updated first. */
export async function fetchPullRequestPage(
  graphql: GraphqlFn, owner: string, repo: string, options: { after?: string | null; size?: number } = {},
): Promise<Page<PullRequestRecord>> {
  const data = await graphql(PULLS_QUERY, { owner, repo, after: options.after ?? null, size: options.size ?? PULLS_PAGE_SIZE });
  const connection = data?.repository?.pullRequests;
  if (!connection) return { items: [], endCursor: null, hasNextPage: false };

  const fullName = `${owner}/${repo}`;
  const items: PullRequestRecord[] = (connection.nodes ?? []).map((node: any): PullRequestRecord => {
    const login: string | null = node.author?.login ?? null;
    const messages = (node.commits?.nodes ?? []).map((n: any) => n.commit?.message ?? '').join('\n\n');
    return {
      full_name: fullName,
      number: node.number,
      state: STATES[node.state] ?? 'open',
      branch: node.headRefName ?? null,
      pr_text: cut(`${node.title ?? ''}\n\n${node.body ?? ''}`),
      commit_messages: cut(messages, MAX_TEXT * 2) ?? '',
      author_login: login,
      author_name: null,
      author_is_bot: node.author?.__typename === 'Bot' || BOT_NAME.test(login ?? ''),
      additions: node.additions ?? 0,
      deletions: node.deletions ?? 0,
      opened_at: new Date(node.createdAt).toISOString(),
      merged_at: node.mergedAt ? new Date(node.mergedAt).toISOString() : null,
      closed_at: node.closedAt ? new Date(node.closedAt).toISOString() : null,
      pr_updated_at: new Date(node.updatedAt).toISOString(),
    };
  });
  return { items, endCursor: connection.pageInfo?.endCursor ?? null, hasNextPage: !!connection.pageInfo?.hasNextPage };
}
