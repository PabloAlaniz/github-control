/** Pure transformation for compare-snapshot DB rows into API shape. */

import type { CompareEntry } from './types';

/** Null stays null: the snapshots counted lines differently, so there is no delta to show. */
const lineDelta = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

export const toCompareEntry = (row: any): CompareEntry => ({
  repo: row.full_name,
  deltas: {
    loc: lineDelta(row.loc_delta),
    fileCount: lineDelta(row.file_count_delta),
    totalLines: lineDelta(row.total_lines_delta),
    sizeKb: parseInt(row.repo_size_kb_delta || '0'),
    stars: parseInt(row.stars_delta || '0'),
    forks: parseInt(row.forks_delta || '0'),
    openIssues: parseInt(row.open_issues_delta || '0'),
  },
  current: {
    loc: parseInt(row.current_loc || '0'),
    fileCount: parseInt(row.current_file_count || '0'),
    totalLines: row.current_total_lines == null ? null : Number(row.current_total_lines),
    stars: parseInt(row.current_stars || '0'),
    fromLoc: parseInt(row.from_loc || '0'),
  },
  isNew: row.is_new === true || row.is_new === 't',
  isRemoved: row.is_removed === true || row.is_removed === 't',
});
