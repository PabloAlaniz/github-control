/**
 * Delivery metrics (DORA's four keys) across repos, from the stored commit and
 * pull request history. No GitHub calls: growth-sync fills that history.
 */
import type { AppContext } from '../application/context';
import type { CommitRecord } from '../application/ports/storage';
import {
  changesOf, deliveryBands, deliverySeries, deliveryTotals,
  type Band, type DeliveryPoint, type DeliveryRules, type DeliveryTotals,
} from '../domain/delivery';
import { resolvePolicy } from '../domain/policy';

export interface DeliveryOptions {
  days: number;
  repos?: string[];
  now?: Date;
}

export interface DeliveryRepoRow extends DeliveryTotals {
  full_name: string;
}

export interface DeliveryReport {
  days: number;
  since: string;
  bucket: 'day' | 'week';
  current: DeliveryTotals;
  previous: DeliveryTotals;
  bands: Record<'frequency' | 'leadTime' | 'failureRate' | 'restore', Band | null>;
  series: DeliveryPoint[];
  repos: DeliveryRepoRow[];
}

const DAY = 86_400_000;
/** How far back a revert can point and still be matched to the change it undoes. */
const REVERT_LOOKBACK_DAYS = 90;

function byRepo<T extends { full_name: string }>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.full_name, [...(groups.get(item.full_name) ?? []), item]);
  return groups;
}

async function load(ctx: AppContext, days: number, now: Date, repos?: string[]) {
  const since = new Date(now.getTime() - days * DAY);
  const previousSince = new Date(now.getTime() - 2 * days * DAY);
  const lookback = new Date(previousSince.getTime() - REVERT_LOOKBACK_DAYS * DAY);
  const [history, pulls] = await Promise.all([
    ctx.storage.growth.listCommits({ since: lookback.toISOString(), repos }),
    ctx.storage.growth.listPullRequests({ since: previousSince.toISOString(), repos }),
  ]);
  const sinceIso = since.toISOString();
  const previousIso = previousSince.toISOString();
  const inWindow = (from: string, at: string | null) => !!at && at >= from;
  return {
    since,
    history,
    current: {
      commits: history.filter((c) => c.committed_at >= sinceIso),
      pulls: pulls.filter((p) => inWindow(sinceIso, p.merged_at)),
    },
    previous: {
      commits: history.filter((c) => c.committed_at >= previousIso && c.committed_at < sinceIso),
      pulls: pulls.filter((p) => inWindow(previousIso, p.merged_at) && p.merged_at! < sinceIso),
    },
  };
}

export async function buildDelivery(ctx: AppContext, options: DeliveryOptions): Promise<DeliveryReport> {
  const now = options.now ?? new Date();
  const { days } = options;
  const rules: DeliveryRules = resolvePolicy(ctx.config).delivery;
  const data = await load(ctx, days, now, options.repos);

  const current = deliveryTotals(data.current.commits, data.current.pulls, data.history, rules, days);
  const previous = deliveryTotals(data.previous.commits, data.previous.pulls, data.history, rules, days);

  const historyByRepo = byRepo(data.history);
  const pullsByRepo = byRepo(data.current.pulls);
  const repos = [...byRepo(data.current.commits).entries()]
    .map(([full_name, commits]) => ({
      full_name,
      ...deliveryTotals(commits, pullsByRepo.get(full_name) ?? [], historyByRepo.get(full_name) ?? [], rules, days),
    }))
    .filter((row) => row.changes > 0)
    .sort((a, b) => b.changes - a.changes || (a.full_name < b.full_name ? -1 : 1));

  const bucket = days > 31 ? 'week' : 'day';
  return {
    days,
    since: data.since.toISOString(),
    bucket,
    current,
    previous,
    bands: deliveryBands(current),
    series: deliverySeries(changesOf(data.current.commits, rules), data.since, now, bucket),
    repos,
  };
}

/** The delivery totals of each repo over the last `days` days, for the alert rules. */
export async function deliveryByRepo(ctx: AppContext, days: number, now = new Date()): Promise<Map<string, DeliveryTotals>> {
  const rules = resolvePolicy(ctx.config).delivery;
  const data = await load(ctx, days, now);
  const historyByRepo = byRepo(data.history);
  const pullsByRepo = byRepo(data.current.pulls);
  const result = new Map<string, DeliveryTotals>();
  for (const [fullName, commits] of byRepo<CommitRecord>(data.current.commits)) {
    result.set(fullName, deliveryTotals(commits, pullsByRepo.get(fullName) ?? [], historyByRepo.get(fullName) ?? [], rules, days));
  }
  return result;
}
