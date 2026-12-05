import { describe, it, expect } from 'vitest';
import {
  DEFAULT_DELIVERY, changesOf, deliveryBands, deliverySeries, deliveryTotals, restoreTimes,
} from '@back/domain/delivery';
import { parsePolicyDocument } from '@back/domain/policy';
import { ruleFinding } from '@back/domain/alerts';
import type { CommitRecord, PullRequestRecord } from '@back/application/ports/storage';

let n = 0;
const commit = (over: Partial<CommitRecord> = {}): CommitRecord => ({
  full_name: 'acme/api', sha: `${(++n).toString(16).padStart(8, '0')}${'0'.repeat(32)}`, committed_at: '2026-12-01T12:00:00Z',
  additions: 1, deletions: 0, author_login: 'ana', author_name: 'Ana', author_is_bot: false,
  message: 'feat: something', pr_number: null, branch: null, pr_text: null, merged_by: null, ...over,
});
const pull = (over: Partial<PullRequestRecord> = {}): PullRequestRecord => ({
  full_name: 'acme/api', number: 1, state: 'merged', branch: 'feat/x', pr_text: null, commit_messages: '',
  author_login: 'ana', author_name: 'Ana', author_is_bot: false, additions: 1, deletions: 0,
  opened_at: '2026-12-01T00:00:00Z', merged_at: '2026-12-01T10:00:00Z', closed_at: '2026-12-01T10:00:00Z',
  pr_updated_at: '2026-12-01T10:00:00Z', ...over,
});

describe('changesOf', () => {
  it('counts a pull request once, however many commits it brought, and each direct commit', () => {
    const changes = changesOf([
      commit({ pr_number: 4, committed_at: '2026-12-01T10:00:00Z' }),
      commit({ pr_number: 4, committed_at: '2026-12-01T11:00:00Z' }),
      commit(), commit(),
    ], DEFAULT_DELIVERY);
    expect(changes).toHaveLength(3);
    expect(changes.find((c) => c.id === '#4')?.landed_at).toBe('2026-12-01T11:00:00Z');
  });

  it('leaves bots out', () => {
    expect(changesOf([commit({ author_login: 'dependabot[bot]' }), commit({ author_is_bot: true })], DEFAULT_DELIVERY)).toEqual([]);
  });

  it('marks reverts and hotfixes as failures, by message or branch', () => {
    const changes = changesOf([
      commit({ message: 'Revert "feat: x"\n\nThis reverts commit abc.' }),
      commit({ pr_number: 9, branch: 'hotfix/login' }),
      commit({ message: 'fix: typo' }),
    ], DEFAULT_DELIVERY);
    expect(changes.map((c) => c.failure)).toEqual([true, true, false]);
  });

  it('uses the patterns of the policy', () => {
    const [change] = changesOf([commit({ message: 'rollback: bad deploy' })], { failurePatterns: ['^rollback'] });
    expect(change.failure).toBe(true);
  });
});

describe('restoreTimes', () => {
  it('matches a git revert to the commit it names, and a GitHub revert to the pull request', () => {
    const original = commit({ committed_at: '2026-12-01T00:00:00Z', pr_number: 11 });
    const viaSha = commit({ committed_at: '2026-12-01T03:00:00Z', message: `Revert "x"\n\nThis reverts commit ${original.sha.slice(0, 12)}.` });
    const viaPull = commit({ committed_at: '2026-12-02T00:00:00Z', message: 'Revert "x" (#12)', pr_text: 'Reverts acme/api#11' });
    const unknown = commit({ message: 'Revert "y"\n\nThis reverts commit ffffffff.' });
    expect(restoreTimes([viaSha, viaPull, unknown], [original])).toEqual([3, 24]);
  });

  it('ignores a match in another repo', () => {
    const original = commit({ full_name: 'acme/web' });
    expect(restoreTimes([commit({ message: `Revert\n\nThis reverts commit ${original.sha}.` })], [original])).toEqual([]);
  });
});

describe('deliveryTotals and bands', () => {
  it('puts the four keys together', () => {
    const original = commit({ committed_at: '2026-11-30T23:00:00Z' });
    const commits = [
      commit({ pr_number: 1 }), commit({ pr_number: 2 }), commit({ pr_number: 3 }),
      commit({ committed_at: '2026-12-01T00:00:00Z', message: `Revert "x"\n\nThis reverts commit ${original.sha}.` }),
    ];
    const pulls = [
      pull({ number: 1 }),
      pull({ number: 2, opened_at: '2026-11-30T00:00:00Z', merged_at: '2026-12-01T00:00:00Z' }),
      pull({ number: 3, author_login: 'renovate[bot]', opened_at: '2026-11-01T00:00:00Z' }),
      pull({ number: 4, state: 'closed', merged_at: null }),
    ];
    const totals = deliveryTotals(commits, pulls, [original, ...commits], DEFAULT_DELIVERY, 7);
    expect(totals).toEqual({
      changes: 4, perWeek: 4, failures: 1, failureRate: 25,
      leadTimeHours: 17, merged: 2, restoreHours: 1, reverts: 1,
    });
    expect(deliveryBands(totals)).toEqual({ frequency: 'high', leadTime: 'elite', failureRate: 'low', restore: 'elite' });
  });

  it('says nothing it cannot know', () => {
    const totals = deliveryTotals([], [], [], DEFAULT_DELIVERY, 30);
    expect(totals).toMatchObject({ changes: 0, failureRate: null, leadTimeHours: null, restoreHours: null });
    expect(deliveryBands(totals)).toEqual({ frequency: null, leadTime: null, failureRate: null, restore: null });
  });
});

describe('deliverySeries', () => {
  it('fills every week of the window and counts changes and failures', () => {
    const changes = changesOf([commit({ committed_at: '2026-11-25T10:00:00Z' }), commit({ committed_at: '2026-11-26T10:00:00Z', branch: 'hotfix/a' })], DEFAULT_DELIVERY);
    const series = deliverySeries(changes, new Date('2026-11-16T00:00:00Z'), new Date('2026-12-01T00:00:00Z'), 'week');
    expect(series).toEqual([
      { date: '2026-11-16', changes: 0, failures: 0 },
      { date: '2026-11-23', changes: 2, failures: 1 },
      { date: '2026-11-30', changes: 0, failures: 0 },
    ]);
  });
});

describe('delivery in the policy and the alert rules', () => {
  it('validates the failure patterns', () => {
    expect(parsePolicyDocument('delivery: { failure_patterns: ["^rollback"] }').errors).toEqual([]);
    expect(parsePolicyDocument('delivery: { failure_patterns: ["(oops"] }').errors).toEqual([expect.stringMatching(/not a valid regular expression/)]);
  });

  it('fires the delivery rules from the delivery totals', () => {
    const now = new Date();
    const signals = { delivery: { failureRate: 30, leadTimeHours: 80 } };
    const rule = (when: any) => ({ id: 'r', label: 'R', when });
    expect(ruleFinding(rule({ change_failure_rate_over: 20 }), {}, signals, now)).toBe('30% of changes were reverts or hotfixes');
    expect(ruleFinding(rule({ change_failure_rate_over: 40 }), {}, signals, now)).toBeNull();
    expect(ruleFinding(rule({ lead_time_over_hours: 72 }), {}, signals, now)).toBe('pull requests take 80 h to merge');
    expect(ruleFinding(rule({ lead_time_over_hours: 72 }), {}, {}, now)).toBeNull();
  });
});
