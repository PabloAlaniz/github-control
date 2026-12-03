import type {
  CommitRecord, GrowthQuery, GrowthSyncState, PullRequestRecord,
} from '../../../application/ports/storage';
import { isoTimestamp, type SqlClient, type Statement } from './client';
import { inListCondition } from './filters';

const COMMIT_COLUMNS = [
  'full_name', 'sha', 'committed_at', 'additions', 'deletions', 'author_login', 'author_name', 'author_is_bot',
  'message', 'pr_number', 'branch', 'pr_text', 'merged_by',
] as const;

const PULL_COLUMNS = [
  'full_name', 'number', 'state', 'branch', 'pr_text', 'commit_messages', 'author_login', 'author_name',
  'author_is_bot', 'additions', 'deletions', 'opened_at', 'merged_at', 'closed_at', 'pr_updated_at',
] as const;

const STATE_COLUMNS = [
  'full_name', 'backfill_since', 'commits_cursor', 'commits_backfilled', 'newest_commit_at',
  'prs_cursor', 'prs_backfilled', 'newest_pr_update_at', 'synced_at',
] as const;

/** `INSERT ... ON CONFLICT (key) DO UPDATE` of every column but the key. */
function upsert(table: string, columns: readonly string[], key: string[], record: Record<string, unknown>): Statement {
  const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
  const updates = columns.filter((c) => !key.includes(c)).map((c) => `${c} = EXCLUDED.${c}`).join(', ');
  return {
    sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})
      ON CONFLICT (${key.join(', ')}) DO UPDATE SET ${updates}`,
    params: columns.map((c) => record[c] ?? null),
  };
}

function toCommit(row: any): CommitRecord {
  return {
    ...row,
    committed_at: isoTimestamp(row.committed_at)!,
    additions: Number(row.additions),
    deletions: Number(row.deletions),
    author_is_bot: Boolean(row.author_is_bot),
    pr_number: row.pr_number === null ? null : Number(row.pr_number),
  };
}

function toPull(row: any): PullRequestRecord {
  return {
    ...row,
    number: Number(row.number),
    additions: Number(row.additions),
    deletions: Number(row.deletions),
    author_is_bot: Boolean(row.author_is_bot),
    opened_at: isoTimestamp(row.opened_at)!,
    merged_at: isoTimestamp(row.merged_at),
    closed_at: isoTimestamp(row.closed_at),
    pr_updated_at: isoTimestamp(row.pr_updated_at)!,
  };
}

export async function upsertCommits(db: SqlClient, commits: CommitRecord[]): Promise<void> {
  if (commits.length === 0) return;
  await db.batch(commits.map((c) => upsert('repo_commits', COMMIT_COLUMNS, ['full_name', 'sha'], { ...c })));
}

export async function upsertPullRequests(db: SqlClient, pulls: PullRequestRecord[]): Promise<void> {
  if (pulls.length === 0) return;
  await db.batch(pulls.map((p) => upsert('repo_pull_requests', PULL_COLUMNS, ['full_name', 'number'], { ...p })));
}

export async function listCommits(db: SqlClient, query: GrowthQuery): Promise<CommitRecord[]> {
  const only = inListCondition('full_name', query.repos, 2);
  const rows = await db.query(`
    SELECT ${COMMIT_COLUMNS.join(', ')} FROM repo_commits
    WHERE committed_at >= $1${only.sql}
    ORDER BY committed_at, full_name, sha
  `, [query.since, ...only.params]);
  return rows.map(toCommit);
}

export async function listPullRequests(db: SqlClient, query: GrowthQuery): Promise<PullRequestRecord[]> {
  const only = inListCondition('full_name', query.repos, 2);
  const rows = await db.query(`
    SELECT ${PULL_COLUMNS.join(', ')} FROM repo_pull_requests
    WHERE (opened_at >= $1 OR merged_at >= $1 OR closed_at >= $1)${only.sql}
    ORDER BY opened_at, full_name, number
  `, [query.since, ...only.params]);
  return rows.map(toPull);
}

export async function getSyncState(db: SqlClient, fullName: string): Promise<GrowthSyncState | null> {
  const row = await db.queryOne<any>(
    `SELECT ${STATE_COLUMNS.join(', ')} FROM growth_sync_state WHERE full_name = $1`, [fullName],
  );
  if (!row) return null;
  return {
    ...row,
    commits_backfilled: Boolean(row.commits_backfilled),
    prs_backfilled: Boolean(row.prs_backfilled),
    newest_commit_at: isoTimestamp(row.newest_commit_at),
    newest_pr_update_at: isoTimestamp(row.newest_pr_update_at),
    synced_at: isoTimestamp(row.synced_at),
  };
}

export async function saveSyncState(db: SqlClient, state: GrowthSyncState): Promise<void> {
  await db.batch([upsert('growth_sync_state', STATE_COLUMNS, ['full_name'], { ...state })]);
}
