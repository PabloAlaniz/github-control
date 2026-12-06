/**
 * Delivery metrics in the style of DORA's four keys, from the commit and pull
 * request history the growth page already keeps:
 *
 * - deployment frequency: changes landed on the default branch per week (a
 *   merged pull request, or a commit pushed straight to the branch);
 * - lead time: from opening a pull request to merging it (median);
 * - change failure rate: the share of those changes that undo or patch an
 *   earlier one (reverts and hotfixes, by the patterns of the policy);
 * - time to restore: from a change to its revert (median).
 *
 * Changes by bots are left out: dependency updates would drown the rest.
 * Pure: no storage or HTTP imports.
 */
import type { CommitRecord, PullRequestRecord } from '../application/ports/storage';
import { isBotLogin } from './authorship';

export interface DeliveryRules {
  /** Matched against the first line of a commit message and the branch of its pull request. */
  failurePatterns: string[];
}

/** GitHub's own revert message ("Revert "…""), and hotfix branches. */
export const DEFAULT_DELIVERY: DeliveryRules = {
  failurePatterns: ['^Revert\\b', '^hotfix([/_-]|\\b)'],
};

export interface DeliveryTotals {
  /** Changes landed on the default branch. */
  changes: number;
  perWeek: number;
  /** Changes that are a revert or a hotfix. */
  failures: number;
  /** 0–100; null without changes. */
  failureRate: number | null;
  /** Median hours from opening a pull request to merging it. */
  leadTimeHours: number | null;
  /** Merged pull requests behind the lead time. */
  merged: number;
  /** Median hours from a change to its revert. */
  restoreHours: number | null;
  reverts: number;
}

export type Band = 'elite' | 'high' | 'medium' | 'low';

const DAY = 86_400_000;
const HOUR = 3_600_000;

const isBot = (login: string | null, flagged: boolean) => flagged || isBotLogin(login);

function compile(patterns: string[]): RegExp[] {
  return patterns.flatMap((pattern) => {
    try {
      return [new RegExp(pattern, 'i')];
    } catch {
      return [];
    }
  });
}

/** A change on the default branch: a merged pull request, or a commit pushed straight to it. */
export interface Change {
  full_name: string;
  /** `#12` for a pull request, the sha otherwise. */
  id: string;
  landed_at: string;
  failure: boolean;
}

/** Groups the commits of the default branch into changes: one per pull request, one per direct commit. */
export function changesOf(commits: CommitRecord[], rules: DeliveryRules): Change[] {
  const patterns = compile(rules.failurePatterns);
  const matches = (text: string | null) => !!text && patterns.some((pattern) => pattern.test(text));
  const changes = new Map<string, Change>();
  for (const commit of commits) {
    if (isBot(commit.author_login, commit.author_is_bot)) continue;
    const id = commit.pr_number !== null ? `#${commit.pr_number}` : commit.sha;
    const key = `${commit.full_name}\u0000${id}`;
    const failure = matches(commit.message.split('\n')[0]) || matches(commit.branch);
    const known = changes.get(key);
    if (known) {
      known.failure ||= failure;
      if (commit.committed_at > known.landed_at) known.landed_at = commit.committed_at;
    } else {
      changes.set(key, { full_name: commit.full_name, id, landed_at: commit.committed_at, failure });
    }
  }
  return [...changes.values()];
}

/**
 * Hours from each reverted change to its revert, for the reverts that say what
 * they undo: "This reverts commit <sha>." (git) or "Reverts owner/repo#12" (GitHub).
 */
export function restoreTimes(reverts: CommitRecord[], history: CommitRecord[]): number[] {
  const bySha = new Map(history.map((commit) => [`${commit.full_name}\u0000${commit.sha}`, commit]));
  const byPull = new Map<string, CommitRecord>();
  for (const commit of history) {
    if (commit.pr_number !== null) byPull.set(`${commit.full_name}\u0000${commit.pr_number}`, commit);
  }
  const hours: number[] = [];
  for (const revert of reverts) {
    const sha = /This reverts commit ([0-9a-f]{7,40})/i.exec(revert.message)?.[1];
    const pull = /Reverts [\w.-]+\/[\w.-]+#(\d+)/i.exec(`${revert.message}\n${revert.pr_text ?? ''}`)?.[1];
    let original: CommitRecord | undefined;
    if (sha) {
      original = bySha.get(`${revert.full_name}\u0000${sha}`)
        ?? history.find((commit) => commit.full_name === revert.full_name && commit.sha.startsWith(sha));
    } else if (pull) {
      original = byPull.get(`${revert.full_name}\u0000${pull}`);
    }
    if (!original) continue;
    const elapsed = new Date(revert.committed_at).getTime() - new Date(original.committed_at).getTime();
    if (elapsed >= 0) hours.push(elapsed / HOUR);
  }
  return hours;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value * 10) / 10;
}

/** The four keys over a window, from the changes and pull requests of that window. */
export function deliveryTotals(
  commits: CommitRecord[], pulls: PullRequestRecord[], history: CommitRecord[], rules: DeliveryRules, days: number,
): DeliveryTotals {
  const changes = changesOf(commits, rules);
  const failures = changes.filter((change) => change.failure).length;
  const merged = pulls.filter((pull) => pull.merged_at && !isBot(pull.author_login, pull.author_is_bot));
  const reverts = commits.filter((commit) => !isBot(commit.author_login, commit.author_is_bot) && /^Revert\b/i.test(commit.message));
  const restore = restoreTimes(reverts, history);
  return {
    changes: changes.length,
    perWeek: Math.round((changes.length / Math.max(days, 1)) * 7 * 10) / 10,
    failures,
    failureRate: changes.length > 0 ? Math.round((failures / changes.length) * 1000) / 10 : null,
    leadTimeHours: median(merged.map((pull) => (new Date(pull.merged_at!).getTime() - new Date(pull.opened_at).getTime()) / HOUR)),
    merged: merged.length,
    restoreHours: median(restore),
    reverts: restore.length,
  };
}

/**
 * Where each key falls in DORA's performance bands (elite, high, medium, low).
 * Null when there is not enough data to say.
 */
export function deliveryBands(totals: DeliveryTotals): Record<'frequency' | 'leadTime' | 'failureRate' | 'restore', Band | null> {
  const band = (value: number | null, limits: [number, number, number], higherIsBetter = false): Band | null => {
    if (value === null) return null;
    const [elite, high, medium] = limits;
    if (higherIsBetter) return value >= elite ? 'elite' : value >= high ? 'high' : value >= medium ? 'medium' : 'low';
    return value <= elite ? 'elite' : value <= high ? 'high' : value <= medium ? 'medium' : 'low';
  };
  return {
    // Several a day, about daily to weekly, weekly to monthly, less.
    frequency: totals.changes > 0 ? band(totals.perWeek, [7, 1, 0.25], true) : null,
    // Under a day, a week, a month.
    leadTime: band(totals.leadTimeHours, [24, 24 * 7, 24 * 30]),
    failureRate: band(totals.failureRate, [5, 10, 15]),
    // Under an hour, a day, a week.
    restore: band(totals.restoreHours, [1, 24, 24 * 7]),
  };
}

/** Monday of the ISO week of a 'YYYY-MM-DD' day. */
export function weekOf(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

export interface DeliveryPoint {
  /** First day of the bucket, 'YYYY-MM-DD'. */
  date: string;
  changes: number;
  failures: number;
}

/** Changes and failures per day or per week, every bucket of the window included. */
export function deliverySeries(changes: Change[], since: Date, now: Date, bucket: 'day' | 'week'): DeliveryPoint[] {
  const keyOf = (day: string) => (bucket === 'week' ? weekOf(day) : day);
  const points = new Map<string, DeliveryPoint>();
  for (let t = since.getTime(); t <= now.getTime(); t += DAY) {
    const key = keyOf(new Date(t).toISOString().slice(0, 10));
    if (!points.has(key)) points.set(key, { date: key, changes: 0, failures: 0 });
  }
  for (const change of changes) {
    const point = points.get(keyOf(change.landed_at.slice(0, 10)));
    if (!point) continue;
    point.changes += 1;
    if (change.failure) point.failures += 1;
  }
  return [...points.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}
