import { describe, expect, it, beforeEach } from 'vitest';
import app from '@back/index';
import type { CommitRecord, PullRequestRecord, Storage } from '@back/application/ports/storage';
import { buildGrowth, median } from '@back/services/growth.service';
import { memoryEnv, mockEnv } from '../helpers';

const DAY = 86_400_000;
const ago = (days: number, hours = 0) => new Date(Date.now() - days * DAY - hours * 3_600_000).toISOString();

let sha = 0;
const commit = (daysAgo: number, extra: Partial<CommitRecord> = {}): CommitRecord => ({
  full_name: 'acme/api', sha: `s${sha++}`, committed_at: ago(daysAgo), additions: 10, deletions: 0,
  author_login: 'ana', author_name: 'Ana', author_is_bot: false, message: 'fix: x',
  pr_number: null, branch: null, pr_text: null, merged_by: null, ...extra,
});
const pull = (number: number, extra: Partial<PullRequestRecord> = {}): PullRequestRecord => ({
  full_name: 'acme/api', number, state: 'merged', branch: 'feat/x', pr_text: 'T', commit_messages: 'x',
  author_login: 'ana', author_name: null, author_is_bot: false, additions: 1, deletions: 0,
  opened_at: ago(3, 10), merged_at: ago(3), closed_at: ago(3), pr_updated_at: ago(3), ...extra,
});

let env: any;
let storage: Storage;
const request = (path: string, init: RequestInit = {}) =>
  app.request(path, { ...init, headers: { Authorization: `Bearer ${mockEnv.API_KEY}`, 'Content-Type': 'application/json' } }, env);

describe('growth', () => {
  beforeEach(async () => {
    ({ env, storage } = memoryEnv({ POLICY: 'attribution: { agent_trailers: [Acme-Agent], branch_agents: { "intel/": scout } }' }));
    await storage.growth.upsertCommits([
      commit(1, { message: 'feat: a\n\nAcme-Agent: builder', additions: 30, deletions: 10, author_name: 'Claude', author_login: null, merged_by: 'ana' }),
      commit(2, { message: 'feat: b\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>', additions: 20 }),
      commit(3, { additions: 15, deletions: 5, author_login: 'bob', author_name: 'Bob' }),
      commit(4, { message: 'Bump x', author_login: null, author_name: 'dependabot[bot]', author_is_bot: true, additions: 2 }),
      commit(5, { full_name: 'acme/web', branch: 'intel/weekly', additions: 8, deletions: 2 }),
      // The period before.
      commit(40, { additions: 100 }),
      commit(45, { message: 'x\n\nAcme-Agent: builder', additions: 100 }),
    ]);
    await storage.growth.upsertPullRequests([
      pull(1, { commit_messages: 'a\n\nAcme-Agent: builder', opened_at: ago(2, 4), merged_at: ago(2) }),
      pull(2, { commit_messages: 'b\n\nAcme-Agent: builder', state: 'closed', merged_at: null, closed_at: ago(1) }),
      pull(3, { commit_messages: 'c\n\nAcme-Agent: builder', state: 'open', merged_at: null, closed_at: null }),
      pull(4, { branch: 'claude/y', opened_at: ago(5, 2), merged_at: ago(5) }),
      pull(5, { author_login: 'renovate', author_is_bot: true }),
      pull(6, { opened_at: ago(60), merged_at: ago(59) }), // opened before the period
    ]);
  });

  it('classifies every change with the policy in force and adds it up', async () => {
    const response = await request('/api/growth?days=30');
    expect(response.status).toBe(200);
    const report = await response.json();

    expect(report.days).toBe(30);
    expect(report.bucket).toBe('day');
    expect(report.current).toEqual({
      commits: 5, lines: 40 + 20 + 20 + 2 + 10, net: 20 + 20 + 10 + 2 + 6,
      linesByClass: { autonomous: 50, assisted: 20, manual: 20, bot: 2 },
      commitsByClass: { autonomous: 2, assisted: 1, manual: 1, bot: 1 },
      autonomousShare: 54.3, aiShare: 76.1,
    });
    expect(report.previous).toMatchObject({ commits: 2, lines: 200, autonomousShare: 50, aiShare: 50 });

    expect(report.series).toHaveLength(31);
    expect(report.series.reduce((sum: number, p: any) => sum + p.autonomous + p.assisted + p.manual + p.bot, 0)).toBe(92);

    expect(report.agents).toEqual([
      { agent: 'builder', commits: 1, lines: 40, opened: 3, merged: 1, closedUnmerged: 1, open: 1, mergeRate: 50, medianHoursToMerge: 4 },
      { agent: 'scout', commits: 1, lines: 10, opened: 0, merged: 0, closedUnmerged: 0, open: 0, mergeRate: null, medianHoursToMerge: null },
    ]);
    expect(report.pullRequests.assisted).toMatchObject({ opened: 1, merged: 1, medianHoursToMerge: 2 });
    expect(report.pullRequests.bot).toMatchObject({ opened: 1 });
    expect(report.models).toEqual([{ model: 'Opus 5.5', commits: 1, lines: 20 }]);

    // The agent's commit is credited to whoever merged it; the bot's to nobody.
    expect(report.people).toEqual([
      { login: 'ana', commits: 3, lines: 70, aiShare: 100, medianHoursToMerge: 3 },
      { login: 'bob', commits: 1, lines: 20, aiShare: 0, medianHoursToMerge: null },
    ]);
    expect(report.repos.map((r: any) => [r.full_name, r.lines, r.autonomousShare])).toEqual([
      ['acme/api', 82, 48.8], ['acme/web', 10, 100],
    ]);
  });

  it('applies a change of the rules to the stored history at once', async () => {
    env.POLICY = '';
    const report = await (await request('/api/growth?days=30')).json();
    // Without the project trailer and branch rule, the agent's work counts as assisted (its author is Claude).
    expect(report.current.linesByClass).toEqual({ autonomous: 0, assisted: 60, manual: 30, bot: 2 });
    expect(report.agents).toEqual([]);
  });

  it('limits the report to some repos, or to one', async () => {
    const posted = await (await request('/api/growth', { method: 'POST', body: JSON.stringify({ days: 30, repos: ['acme/web'] }) })).json();
    expect(posted.current.lines).toBe(10);
    const one = await (await request('/api/growth/repo/acme/web?days=30')).json();
    expect(one.repos).toEqual([expect.objectContaining({ full_name: 'acme/web', lines: 10 })]);
    expect((await request('/api/growth', { method: 'POST', body: JSON.stringify({ days: 0 }) })).status).toBe(400);
  });

  it('groups long periods by week and falls back to 30 days on a bad parameter', async () => {
    const long = await (await request('/api/growth?days=180')).json();
    expect(long.bucket).toBe('week');
    expect(long.series.every((p: any) => new Date(`${p.date}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
    expect((await (await request('/api/growth?days=abc')).json()).days).toBe(30);
  });

  it('is empty, not broken, before the first sync', async () => {
    const empty = memoryEnv();
    const report = await buildGrowth({ config: empty.env, storage: empty.storage }, { days: 7 });
    expect(report.current).toMatchObject({ commits: 0, lines: 0, aiShare: null, autonomousShare: null });
    expect(report.agents).toEqual([]);
  });

  it('takes the median of an even or odd count', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(2.5);
  });
});
