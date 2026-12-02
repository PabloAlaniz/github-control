/** Activity status of a repo, by days since its last commit. Pure: no storage or HTTP imports. */
import type { Policy } from './policy';

export type ActivityStatus = 'active' | 'inactive' | 'abandoned';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Under `activeDays` since the last commit: active; under `abandonedDays`:
 * inactive; from then on, or with no commit date at all: abandoned.
 */
export function activityStatus(
  lastCommitAt: string | Date | null | undefined,
  thresholds: Policy['activity'],
  now: number = Date.now(),
): ActivityStatus {
  if (!lastCommitAt) return 'abandoned';
  const time = new Date(lastCommitAt).getTime();
  if (Number.isNaN(time)) return 'abandoned';
  const days = (now - time) / DAY_MS;
  if (days < thresholds.activeDays) return 'active';
  if (days < thresholds.abandonedDays) return 'inactive';
  return 'abandoned';
}
