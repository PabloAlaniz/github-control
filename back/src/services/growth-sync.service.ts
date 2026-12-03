/**
 * Keeps the commit and pull request history of a repo in storage, a few
 * pages per sync: the first syncs walk back to the policy's
 * `growth.backfill_days` (resuming where the last one stopped), later ones
 * fetch only what is new. Nothing here decides who wrote what: that is done
 * when the history is read (growth.service), with the policy in force then.
 */
import type { AppContext } from '../application/context';
import type { GrowthSyncState } from '../application/ports/storage';
import { resolvePolicy } from '../domain/policy';
import { getOctokit } from '../lib/github/client';
import { fetchCommitPage, fetchPullRequestPage, type GraphqlFn, type Page } from '../lib/github/history';

export interface GrowthSyncOptions {
  /** Pages of commits, and of pull requests, fetched at most per call (keeps a sync bounded). */
  maxPages?: number;
  graphql?: GraphqlFn;
  now?: Date;
}

export interface GrowthSyncResult {
  commits: number;
  pullRequests: number;
  /** True while the first fetch has not reached `backfill_since` yet. */
  backfilling: boolean;
}

const DAY = 86_400_000;
/** Re-read this much before the newest record, for commits whose date is older than their push. */
const COMMIT_OVERLAP = 3 * DAY;
/** Page size for a second try when GitHub times out on a page (very large commits are slow to count). */
const SMALL_PAGE = 10;

const latest = (dates: (string | null)[]) =>
  dates.filter(Boolean).reduce<string | null>((max, d) => (!max || d! > max ? d : max), null);

const isTimeout = (error: any) => [502, 503, 504].includes(error?.status);

/** One page; when GitHub gives up on it, the same page again in smaller pieces. */
async function page<T>(fetch: (size?: number) => Promise<Page<T>>): Promise<Page<T>> {
  try {
    return await fetch();
  } catch (error) {
    if (!isTimeout(error)) throw error;
    return fetch(SMALL_PAGE);
  }
}

export async function syncRepoGrowth(
  ctx: AppContext, owner: string, repo: string, options: GrowthSyncOptions = {},
): Promise<GrowthSyncResult> {
  const { maxPages = 10, now = new Date() } = options;
  const graphql: GraphqlFn = options.graphql ?? ((query, vars) => getOctokit(ctx.config).graphql(query, vars));
  const fullName = `${owner}/${repo}`;
  const store = ctx.storage.growth;
  const { backfillDays } = resolvePolicy(ctx.config).growth;
  const horizon = new Date(now.getTime() - backfillDays * DAY).toISOString();

  let state: GrowthSyncState = (await store.getSyncState(fullName)) ?? {
    full_name: fullName, backfill_since: horizon,
    commits_cursor: null, commits_backfilled: false, newest_commit_at: null,
    prs_cursor: null, prs_backfilled: false, newest_pr_update_at: null, synced_at: null,
  };
  // The policy now asks for more history than was fetched: walk back again (stored records are kept).
  if (!state.backfill_since || new Date(state.backfill_since).getTime() > new Date(horizon).getTime() + DAY) {
    state = { ...state, backfill_since: horizon, commits_cursor: null, commits_backfilled: false, prs_cursor: null, prs_backfilled: false };
  }
  const since = state.backfill_since!;
  // Saved after every page, so a sync that fails half way keeps what it fetched.
  const save = (changes: Partial<GrowthSyncState>) => {
    state = { ...state, ...changes, synced_at: now.toISOString() };
    return store.saveSyncState(state);
  };
  let commits = 0;
  let pullRequests = 0;

  // ── Commits on the default branch ──
  {
    const backfill = !state.commits_backfilled;
    const from = backfill || !state.newest_commit_at
      ? since
      : new Date(Math.max(new Date(state.newest_commit_at).getTime() - COMMIT_OVERLAP, new Date(since).getTime())).toISOString();
    let after = backfill ? state.commits_cursor : null;
    // Incremental runs move `newest_commit_at` only once they have caught up, so a cut-short run is redone.
    let newest = state.newest_commit_at;
    for (let i = 0; i < maxPages; i++) {
      const result = await page((size) => fetchCommitPage(graphql, owner, repo, { since: from, after, size }));
      await store.upsertCommits(result.items);
      commits += result.items.length;
      newest = latest([newest, ...result.items.map((c) => c.committed_at)]);
      after = result.endCursor;
      const done = !result.hasNextPage;
      if (backfill) {
        await save({ newest_commit_at: newest, commits_backfilled: done, commits_cursor: done ? null : after });
      } else if (done) {
        await save({ newest_commit_at: newest });
      }
      if (done) break;
    }
  }

  // ── Pull requests, most recently updated first ──
  {
    const backfill = !state.prs_backfilled;
    const stopBefore = backfill || !state.newest_pr_update_at ? since : state.newest_pr_update_at;
    let after = backfill ? state.prs_cursor : null;
    let newest = state.newest_pr_update_at;
    for (let i = 0; i < maxPages; i++) {
      const result = await page((size) => fetchPullRequestPage(graphql, owner, repo, { after, size }));
      const fresh = result.items.filter((p) => p.pr_updated_at >= stopBefore);
      await store.upsertPullRequests(fresh);
      pullRequests += fresh.length;
      newest = latest([newest, ...fresh.map((p) => p.pr_updated_at)]);
      after = result.endCursor;
      const done = !result.hasNextPage || fresh.length < result.items.length;
      if (backfill) {
        await save({ newest_pr_update_at: newest, prs_backfilled: done, prs_cursor: done ? null : after });
      } else if (done) {
        await save({ newest_pr_update_at: newest });
      }
      if (done) break;
    }
  }

  await save({});
  return { commits, pullRequests, backfilling: !state.commits_backfilled || !state.prs_backfilled };
}
