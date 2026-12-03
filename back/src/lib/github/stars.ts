import type { AppConfig } from '../../config';
import { getOctokit } from './client';

/** Stars created on each day of a repo's life, as GitHub's star history reports them. */
export interface StarCount {
  /** 'YYYY-MM-DD'. */
  day: string;
  stars: number;
}

interface StarWeek {
  /** Unix seconds of the week's first day (Sunday). */
  week: number;
  total: number;
  /** New stars per day of the week, starting on Sunday. */
  days: number[];
}

const PER_PAGE = 30; // the endpoint's maximum
const MAX_PAGES = 100; // the endpoint's maximum

/** Turns the weekly series into days with new stars, oldest first. */
export function starDaysFromWeeks(weeks: StarWeek[]): StarCount[] {
  const out: StarCount[] = [];
  for (const week of weeks) {
    week.days.forEach((stars, i) => {
      if (stars > 0) out.push({ day: new Date((week.week + i * 86400) * 1000).toISOString().slice(0, 10), stars });
    });
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/**
 * Fetches the whole star history of a repo: pages go from the newest week back
 * to the week the repo was created. It does not expose who starred.
 */
export async function getStarHistory(env: AppConfig, owner: string, repo: string): Promise<StarCount[]> {
  const octokit = getOctokit(env);
  const weeks: StarWeek[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { data } = await octokit.request('GET /repos/{owner}/{repo}/stargazers/history', {
      owner, repo, per_page: PER_PAGE, page,
    });
    const batch = data as unknown as StarWeek[];
    weeks.push(...batch);
    if (batch.length < PER_PAGE) break;
  }
  return starDaysFromWeeks(weeks);
}
