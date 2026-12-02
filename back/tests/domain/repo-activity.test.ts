import { describe, expect, it } from 'vitest';
import { DEFAULT_ACTIVITY, buildPolicy, parsePolicyDocument, serializePolicy } from '@back/domain/policy';
import { activityStatus } from '@back/domain/repo-activity';
import { diffPolicies } from '@back/services/policy.service';

const NOW = Date.UTC(2026, 11, 1);
const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();

describe('activity status', () => {
  it('splits repos at the default 30 and 180 days', () => {
    expect(activityStatus(daysAgo(29), DEFAULT_ACTIVITY, NOW)).toBe('active');
    expect(activityStatus(daysAgo(30), DEFAULT_ACTIVITY, NOW)).toBe('inactive');
    expect(activityStatus(daysAgo(179), DEFAULT_ACTIVITY, NOW)).toBe('inactive');
    expect(activityStatus(daysAgo(180), DEFAULT_ACTIVITY, NOW)).toBe('abandoned');
  });

  it('calls a repo without a usable commit date abandoned', () => {
    expect(activityStatus(null, DEFAULT_ACTIVITY, NOW)).toBe('abandoned');
    expect(activityStatus('not a date', DEFAULT_ACTIVITY, NOW)).toBe('abandoned');
  });

  it('follows the thresholds it is given', () => {
    const thresholds = { activeDays: 60, abandonedDays: 365 };
    expect(activityStatus(daysAgo(45), thresholds, NOW)).toBe('active');
    expect(activityStatus(daysAgo(200), thresholds, NOW)).toBe('inactive');
  });
});

describe('activity in the policy', () => {
  it('defaults to 30 and 180 days', () => {
    expect(buildPolicy({}).activity).toEqual({ activeDays: 30, abandonedDays: 180 });
  });

  it('reads the thresholds a document sets, keeping the default for the one it leaves out', () => {
    const { document, errors } = parsePolicyDocument('activity:\n  active_days: 60\n');
    expect(errors).toEqual([]);
    expect(buildPolicy(document!).activity).toEqual({ activeDays: 60, abandonedDays: 180 });
  });

  it('rejects active_days that is not under abandoned_days', () => {
    const { document, errors } = parsePolicyDocument('activity:\n  active_days: 200\n');
    expect(document).toBeNull();
    expect(errors[0]).toMatch(/active_days \(200\) must be less than abandoned_days \(180\)/);
  });

  it('rejects unknown keys and non-integers', () => {
    expect(parsePolicyDocument('activity:\n  idle_days: 10\n').document).toBeNull();
    expect(parsePolicyDocument('activity:\n  active_days: 1.5\n').document).toBeNull();
  });

  it('survives a round trip and shows up in the diff', () => {
    const policy = buildPolicy(parsePolicyDocument('activity:\n  active_days: 14\n  abandoned_days: 90\n').document!);
    expect(buildPolicy(parsePolicyDocument(serializePolicy(policy)).document!)).toEqual(policy);
    expect(diffPolicies(buildPolicy({}), policy)).toEqual([
      { section: 'activity', key: 'abandoned_days', from: 180, to: 90 },
      { section: 'activity', key: 'active_days', from: 30, to: 14 },
    ]);
  });
});
