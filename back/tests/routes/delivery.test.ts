import { describe, expect, it, beforeEach } from 'vitest';
import app from '@back/index';
import type { CommitRecord, PullRequestRecord, Storage } from '@back/application/ports/storage';
import { buildReport } from '@back/services/report.service';
import { memoryEnv, mockEnv, repoRecord } from '../helpers';

const DAY = 86_400_000;
const ago = (days: number, hours = 0) => new Date(Date.now() - days * DAY - hours * 3_600_000).toISOString();

let sha = 0;
const commit = (daysAgo: number, extra: Partial<CommitRecord> = {}): CommitRecord => ({
  full_name: 'acme/api', sha: `${(sha++).toString(16).padStart(40, 'a')}`, committed_at: ago(daysAgo), additions: 10, deletions: 0,
  author_login: 'ana', author_name: 'Ana', author_is_bot: false, message: 'feat: x',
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

describe('delivery', () => {
  beforeEach(async () => {
    ({ env, storage } = memoryEnv());
    await storage.repos.refreshFromGitHub([repoRecord('acme/api'), repoRecord('acme/web')]);
    const broken = commit(5, { pr_number: 1 });
    await storage.growth.upsertCommits([
      broken,
      commit(3, { pr_number: 2 }),
      commit(4, { message: `Revert "feat: x"\n\nThis reverts commit ${broken.sha}.` }),
      commit(2, { full_name: 'acme/web', pr_number: 7, branch: 'hotfix/login' }),
      commit(1, { author_login: 'dependabot[bot]', author_is_bot: true }),
      // The period before.
      commit(40), commit(45),
    ]);
    await storage.growth.upsertPullRequests([
      pull(1, { opened_at: ago(5, 4), merged_at: ago(5) }),
      pull(2),
      pull(7, { full_name: 'acme/web', opened_at: ago(2, 2), merged_at: ago(2) }),
      pull(8, { author_login: 'renovate[bot]', opened_at: ago(20), merged_at: ago(2) }),
    ]);
  });

  it('reports the four keys, the bands, the period before and each repo', async () => {
    const res = await request('/api/delivery?days=30');
    const body = await res.json() as any;

    expect(res.status).toBe(200);
    expect(body.current).toEqual({
      changes: 4, perWeek: 0.9, failures: 2, failureRate: 50,
      leadTimeHours: 4, merged: 3, restoreHours: 24, reverts: 1,
    });
    expect(body.previous).toMatchObject({ changes: 2, failures: 0 });
    expect(body.bands).toEqual({ frequency: 'medium', leadTime: 'elite', failureRate: 'low', restore: 'high' });
    expect(body.bucket).toBe('day');
    expect(body.series.reduce((sum: number, p: any) => sum + p.changes, 0)).toBe(4);
    expect(body.repos.map((r: any) => [r.full_name, r.changes, r.failures])).toEqual([['acme/api', 3, 1], ['acme/web', 1, 1]]);
  });

  it('narrows to the repos asked for, and to one repo', async () => {
    const filtered = await (await request('/api/delivery', { method: 'POST', body: JSON.stringify({ days: 30, repos: ['acme/web'] }) })).json() as any;
    expect(filtered.current).toMatchObject({ changes: 1, failures: 1, merged: 1 });

    const one = await (await request('/api/delivery/repo/acme/api?days=30')).json() as any;
    expect(one.current).toMatchObject({ changes: 3, failures: 1, reverts: 1 });
  });

  it('opens an alert for a repo over the change failure rate of the policy', async () => {
    env.POLICY = 'alerts: { rules: [{ id: cfr, label: Many reverts, when: { change_failure_rate_over: 40 } }] }';
    await request('/api/alerts/evaluate', { method: 'POST' });

    const alerts = await storage.alerts.listAlerts({ status: 'open' });
    expect(alerts.map((a) => a.title)).toEqual(['Many reverts: acme/web (100% of changes were reverts or hotfixes)']);
  });

  it('puts the failures in the report', async () => {
    const report = await buildReport({ config: env, storage }, 7);
    expect(report.delivery).toMatchObject({ changes: 4, failures: 2, failureRate: 50 });
    expect(report.highlights).toContain('2 of 4 changes landed this week were reverts or hotfixes.');
  });
});
