import { describe, expect, it, vi } from 'vitest';
import { syncRepoGrowth } from '@back/services/growth-sync.service';
import { createMemoryStorage } from '@back/infrastructure/storage/memory';
import { mockEnv } from '../helpers';

const NOW = new Date('2026-06-01T00:00:00.000Z');
const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString();

const commitNode = (sha: string, daysAgo: number, extra: Record<string, unknown> = {}) => ({
  oid: sha, committedDate: at(daysAgo), additions: 10, deletions: 1, message: `feat: ${sha}`,
  author: { name: 'Ana', user: { login: 'ana' } },
  associatedPullRequests: { nodes: [{ number: 1, headRefName: 'claude/x', title: 'T', body: 'B', mergedBy: { login: 'ana' } }] },
  ...extra,
});

const pullNode = (number: number, updatedDaysAgo: number, extra: Record<string, unknown> = {}) => ({
  number, state: 'MERGED', headRefName: 'feat/x', title: 'T', body: 'B',
  createdAt: at(updatedDaysAgo + 1), mergedAt: at(updatedDaysAgo), closedAt: at(updatedDaysAgo), updatedAt: at(updatedDaysAgo),
  additions: 3, deletions: 1, author: { __typename: 'User', login: 'ana' },
  commits: { nodes: [{ commit: { message: 'one\n\nAgent: scout' } }] },
  ...extra,
});

/** A fake GitHub: answers history and pull request queries page by page, from the given pages. */
function fakeGraphql(commitPages: any[][], pullPages: any[][]) {
  const calls: { kind: string; vars: any }[] = [];
  const fn = vi.fn(async (query: string, vars: any) => {
    const kind = query.includes('history(') ? 'commits' : 'pulls';
    calls.push({ kind, vars });
    const pages = kind === 'commits' ? commitPages : pullPages;
    const index = vars.after ? Number(vars.after) : 0;
    const page = { pageInfo: { hasNextPage: index + 1 < pages.length, endCursor: String(index + 1) }, nodes: pages[index] ?? [] };
    return kind === 'commits'
      ? { repository: { defaultBranchRef: { target: { history: page } } } }
      : { repository: { pullRequests: page } };
  });
  return { fn, calls };
}

const context = (policy?: string) => ({ config: { ...mockEnv, POLICY: policy } as any, storage: createMemoryStorage() });

describe('growth sync', () => {
  it('walks back a few pages per sync, resumes where it stopped, then fetches only what is new', async () => {
    const ctx = context('growth: { backfill_days: 30 }');
    const commits = [[commitNode('c3', 1), commitNode('c2', 5)], [commitNode('c1', 20)], [commitNode('c0', 25)]];
    const pulls = [[pullNode(3, 1), pullNode(2, 10)], [pullNode(1, 40)]];
    const first = fakeGraphql(commits, pulls);

    const result = await syncRepoGrowth(ctx, 'acme', 'api', { graphql: first.fn, now: NOW, maxPages: 2 });
    expect(result).toEqual({ commits: 3, pullRequests: 2, backfilling: true });
    expect(first.calls[0].vars).toMatchObject({ owner: 'acme', repo: 'api', since: at(30), after: null });
    let state = await ctx.storage.growth.getSyncState('acme/api');
    expect(state).toMatchObject({
      backfill_since: at(30), commits_cursor: '2', commits_backfilled: false, newest_commit_at: at(1),
      // The second page of pull requests reached past the horizon: done.
      prs_backfilled: true, prs_cursor: null, newest_pr_update_at: at(1), synced_at: NOW.toISOString(),
    });
    // Older than the horizon: not kept.
    expect((await ctx.storage.growth.listPullRequests({ since: at(100) })).map((p) => p.number)).toEqual([2, 3]);

    const second = fakeGraphql(commits, pulls);
    expect(await syncRepoGrowth(ctx, 'acme', 'api', { graphql: second.fn, now: NOW, maxPages: 2 }))
      .toEqual({ commits: 1, pullRequests: 1, backfilling: false });
    expect(second.calls[0].vars.after).toBe('2');
    state = await ctx.storage.growth.getSyncState('acme/api');
    expect(state).toMatchObject({ commits_backfilled: true, commits_cursor: null });
    expect((await ctx.storage.growth.listCommits({ since: at(100) })).map((c) => c.sha)).toEqual(['c0', 'c1', 'c2', 'c3']);

    // Later: from a few days before the newest commit, and pull requests updated since the newest one.
    const later = new Date(NOW.getTime() + 86_400_000);
    const third = fakeGraphql([[commitNode('c4', -1), commitNode('c3', 1)]], [[pullNode(4, -1), pullNode(3, 1)]]);
    expect(await syncRepoGrowth(ctx, 'acme', 'api', { graphql: third.fn, now: later, maxPages: 2 }))
      .toEqual({ commits: 2, pullRequests: 2, backfilling: false });
    expect(third.calls[0].vars).toMatchObject({ since: at(4), after: null });
    expect((await ctx.storage.growth.listCommits({ since: at(100) })).map((c) => c.sha)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
  });

  it('records what tells who wrote each change', async () => {
    const ctx = context();
    const { fn } = fakeGraphql(
      [[
        commitNode('a', 1),
        commitNode('b', 2, { author: { name: 'dependabot[bot]', user: null }, associatedPullRequests: { nodes: [] } }),
      ]],
      [[pullNode(9, 1, { state: 'OPEN', mergedAt: null, closedAt: null, author: { __typename: 'Bot', login: 'renovate' } })]],
    );
    await syncRepoGrowth(ctx, 'acme', 'api', { graphql: fn, now: NOW });

    const [b, a] = await ctx.storage.growth.listCommits({ since: at(10) });
    expect(a).toMatchObject({
      full_name: 'acme/api', sha: 'a', additions: 10, deletions: 1, author_login: 'ana', author_is_bot: false,
      pr_number: 1, branch: 'claude/x', pr_text: 'T\n\nB', merged_by: 'ana',
    });
    expect(b).toMatchObject({ author_login: null, author_name: 'dependabot[bot]', author_is_bot: true, pr_number: null, branch: null, pr_text: null });
    expect(await ctx.storage.growth.listPullRequests({ since: at(10) })).toEqual([expect.objectContaining({
      number: 9, state: 'open', author_is_bot: true, merged_at: null, commit_messages: 'one\n\nAgent: scout',
    })]);
  });

  it('walks back again when the policy asks for more history', async () => {
    const ctx = context('growth: { backfill_days: 10 }');
    await syncRepoGrowth(ctx, 'acme', 'api', { graphql: fakeGraphql([[]], [[]]).fn, now: NOW });
    expect(await ctx.storage.growth.getSyncState('acme/api')).toMatchObject({ commits_backfilled: true, backfill_since: at(10) });

    ctx.config.POLICY = 'growth: { backfill_days: 60 }';
    const again = fakeGraphql([[commitNode('old', 50)]], [[]]);
    await syncRepoGrowth(ctx, 'acme', 'api', { graphql: again.fn, now: NOW });
    expect(again.calls[0].vars.since).toBe(at(60));
    expect(await ctx.storage.growth.getSyncState('acme/api')).toMatchObject({ backfill_since: at(60), commits_backfilled: true });
  });

  it('asks again in smaller pages when GitHub times out, and fails on other errors', async () => {
    const ctx = context();
    const ok = fakeGraphql([[commitNode('a', 1)]], [[]]);
    const fn = vi.fn(async (query: string, vars: any) => {
      if (query.includes('history(') && vars.size === 50) throw Object.assign(new Error('Bad gateway'), { status: 502 });
      return ok.fn(query, vars);
    });
    expect(await syncRepoGrowth(ctx, 'acme', 'api', { graphql: fn, now: NOW })).toMatchObject({ commits: 1 });
    expect(fn.mock.calls.filter(([q]) => q.includes('history(')).map(([, v]) => v.size)).toEqual([50, 10]);

    const denied = vi.fn(async () => { throw Object.assign(new Error('Forbidden'), { status: 403 }); });
    await expect(syncRepoGrowth(context(), 'acme', 'api', { graphql: denied, now: NOW })).rejects.toThrow('Forbidden');
  });

  it('keeps the pages it fetched when a later one fails', async () => {
    const ctx = context();
    const pages = fakeGraphql([[commitNode('c2', 1)], [commitNode('c1', 2)], [commitNode('c0', 3)]], [[]]);
    const fn = vi.fn(async (query: string, vars: any) => {
      if (vars.after === '1') throw Object.assign(new Error('Bad gateway'), { status: 502 });
      return pages.fn(query, vars);
    });
    await expect(syncRepoGrowth(ctx, 'acme', 'api', { graphql: fn, now: NOW })).rejects.toThrow('Bad gateway');
    expect(await ctx.storage.growth.getSyncState('acme/api')).toMatchObject({ commits_cursor: '1', commits_backfilled: false });

    // The next sync resumes from there.
    const resumed = fakeGraphql([[commitNode('c2', 1)], [commitNode('c1', 2)], [commitNode('c0', 3)]], [[]]);
    await syncRepoGrowth(ctx, 'acme', 'api', { graphql: resumed.fn, now: NOW });
    expect(resumed.calls[0].vars.after).toBe('1');
    expect((await ctx.storage.growth.listCommits({ since: at(10) })).map((c) => c.sha)).toEqual(['c0', 'c1', 'c2']);
  });

  it('handles an empty repository', async () => {
    const ctx = context();
    const fn = vi.fn(async () => ({ repository: { defaultBranchRef: null, pullRequests: null } }));
    expect(await syncRepoGrowth(ctx, 'acme', 'empty', { graphql: fn, now: NOW }))
      .toEqual({ commits: 0, pullRequests: 0, backfilling: false });
  });
});
