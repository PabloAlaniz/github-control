/** In-memory store for commit and pull request history. */
import type { CommitRecord, GrowthStore, PullRequestRecord } from '../../../application/ports/storage';
import { clone, compareText, type MemoryDb } from './db';

const pick = <T>(row: Record<string, any>, columns: string[]): T =>
  Object.fromEntries(columns.map((c) => [c, clone(row[c])])) as T;

const COMMIT_COLUMNS = [
  'full_name', 'sha', 'committed_at', 'additions', 'deletions', 'author_login', 'author_name', 'author_is_bot',
  'message', 'pr_number', 'branch', 'pr_text', 'merged_by',
];
const PULL_COLUMNS = [
  'full_name', 'number', 'state', 'branch', 'pr_text', 'commit_messages', 'author_login', 'author_name',
  'author_is_bot', 'additions', 'deletions', 'opened_at', 'merged_at', 'closed_at', 'pr_updated_at',
];
const STATE_COLUMNS = [
  'full_name', 'backfill_since', 'commits_cursor', 'commits_backfilled', 'newest_commit_at',
  'prs_cursor', 'prs_backfilled', 'newest_pr_update_at', 'synced_at',
];

const at = (value: string | null) => (value ? new Date(value).getTime() : -Infinity);

export function createGrowthStore(db: MemoryDb): GrowthStore {
  const inRepos = (repos?: string[]) => {
    const only = repos ? new Set(repos) : null;
    return (row: Record<string, any>) => !only || only.has(row.full_name);
  };

  return {
    async upsertCommits(commits) {
      for (const commit of commits) {
        const values = pick<CommitRecord>(commit as any, COMMIT_COLUMNS);
        const existing = db.table('repo_commits').find((r) => r.full_name === commit.full_name && r.sha === commit.sha);
        if (existing) db.update('repo_commits', existing, values);
        else db.insert('repo_commits', values);
      }
      await db.commit();
    },

    async upsertPullRequests(pulls) {
      for (const pull of pulls) {
        const values = pick<PullRequestRecord>(pull as any, PULL_COLUMNS);
        const existing = db.table('repo_pull_requests').find((r) => r.full_name === pull.full_name && r.number === pull.number);
        if (existing) db.update('repo_pull_requests', existing, values);
        else db.insert('repo_pull_requests', values);
      }
      await db.commit();
    },

    async listCommits({ since, repos }) {
      const from = at(since);
      return db.table('repo_commits')
        .filter((r) => at(r.committed_at) >= from && inRepos(repos)(r))
        .sort((a, b) => at(a.committed_at) - at(b.committed_at)
          || compareText(a.full_name, b.full_name) || compareText(a.sha, b.sha))
        .map((r) => pick<CommitRecord>(r, COMMIT_COLUMNS));
    },

    async listPullRequests({ since, repos }) {
      const from = at(since);
      return db.table('repo_pull_requests')
        .filter((r) => (at(r.opened_at) >= from || at(r.merged_at) >= from || at(r.closed_at) >= from) && inRepos(repos)(r))
        .sort((a, b) => at(a.opened_at) - at(b.opened_at)
          || compareText(a.full_name, b.full_name) || a.number - b.number)
        .map((r) => pick<PullRequestRecord>(r, PULL_COLUMNS));
    },

    async getSyncState(fullName) {
      const row = db.table('growth_sync_state').find((r) => r.full_name === fullName);
      return row ? pick(row, STATE_COLUMNS) : null;
    },

    async saveSyncState(state) {
      const values = pick<Record<string, unknown>>(state as any, STATE_COLUMNS);
      const existing = db.table('growth_sync_state').find((r) => r.full_name === state.full_name);
      if (existing) db.update('growth_sync_state', existing, values);
      else db.insert('growth_sync_state', values);
      await db.commit();
    },
  };
}
