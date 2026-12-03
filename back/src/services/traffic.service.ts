import type { AppContext } from '../application/context';
import type { StarDay } from '../application/ports/storage';
import { getRepoTraffic } from '../lib/github/traffic';
import { getStarHistory, type StarCount } from '../lib/github/stars';

/**
 * Saves the traffic GitHub currently reports for a repo. GitHub drops it after
 * 14 days, so calling this regularly is what builds the history.
 * Returns false when the token has no access to the repo's traffic.
 */
export async function syncRepoTraffic(ctx: AppContext, owner: string, repo: string): Promise<boolean> {
  const traffic = await getRepoTraffic(ctx.config, owner, repo);
  if (!traffic) return false;

  const fullName = `${owner}/${repo}`;
  const today = new Date().toISOString().slice(0, 10);
  await ctx.storage.traffic.upsertDaily(fullName, traffic.days);
  await ctx.storage.traffic.replaceSources(fullName, today, 'referrer', traffic.referrers);
  await ctx.storage.traffic.replaceSources(fullName, today, 'path', traffic.paths);
  return true;
}

/**
 * Star count at the end of each day with new stars, worked backwards from the
 * current count: the history only reports new stars, so counting forwards
 * would drift by every star later removed.
 */
export function starTotals(days: StarCount[], currentStars: number): StarDay[] {
  const out: StarDay[] = [];
  let total = currentStars;
  for (let i = days.length - 1; i >= 0; i--) {
    out.push({ day: days[i].day, stars: days[i].stars, stars_total: Math.max(total, 0) });
    total -= days[i].stars;
  }
  return out.reverse();
}

/**
 * Rebuilds the star history of a repo from GitHub. Repos without stars cost no
 * request; a history GitHub returns empty never wipes a stored one.
 */
export async function syncRepoStars(ctx: AppContext, owner: string, repo: string): Promise<boolean> {
  const fullName = `${owner}/${repo}`;
  const record = await ctx.storage.repos.getRepo(fullName);
  const currentStars = Number(record?.stars ?? 0);
  if (currentStars === 0) {
    await ctx.storage.traffic.replaceStarHistory(fullName, []);
    return true;
  }
  const days = await getStarHistory(ctx.config, owner, repo);
  if (days.length === 0) return false;
  await ctx.storage.traffic.replaceStarHistory(fullName, starTotals(days, currentStars));
  return true;
}

export interface StarSeriesDay {
  day: string;
  /** Stars gained that day. */
  stars: number;
  /** Star count at the end of the day, summed over the repos. */
  stars_total: number;
}

function addUtcDays(day: string, n: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

/**
 * One entry per day of the last `days` days (today included): stars gained
 * and the running star count across repos, carrying each repo's last count forward.
 */
export function starSeries(
  rows: (StarDay & { full_name: string })[], days: number, today = new Date().toISOString().slice(0, 10),
): StarSeriesDay[] {
  const start = addUtcDays(today, -days);
  const totals = new Map<string, number>();
  let i = 0;
  // Everything before the window only sets the starting counts.
  for (; i < rows.length && rows[i].day < start; i++) totals.set(rows[i].full_name, rows[i].stars_total);
  const out: StarSeriesDay[] = [];
  for (let day = start; day <= today; day = addUtcDays(day, 1)) {
    let gained = 0;
    for (; i < rows.length && rows[i].day === day; i++) {
      gained += rows[i].stars;
      totals.set(rows[i].full_name, rows[i].stars_total);
    }
    let total = 0;
    for (const value of totals.values()) total += value;
    out.push({ day, stars: gained, stars_total: total });
  }
  return out;
}

/** Everything the trend charts need: daily traffic, star history and popularity snapshots. */
export async function buildTrafficHistory(ctx: AppContext, days: number, repos?: string[]) {
  const { traffic } = ctx.storage;
  const [daily, starRows, popularity] = await Promise.all([
    traffic.getDailyTotals(days, repos),
    traffic.getStarHistory(repos),
    traffic.getPopularityHistory(days, repos),
  ]);
  return { days, traffic: daily, stars: starSeries(starRows, days), popularity };
}
