import { describe, it, expect, vi } from 'vitest';
import { formatTimeAgo, formatBytes, getLanguageColor, daysSinceLastCommit, isStale, parseLocalDate, describeLines } from '@/lib/formatters';

describe('formatters', () => {
    describe('formatTimeAgo', () => {
        it('returns empty string for null date', () => {
            expect(formatTimeAgo(null)).toBe('');
        });

        it('returns "just now" for seconds ago', () => {
            const now = new Date();
            expect(formatTimeAgo(now.toISOString())).toBe('just now');
        });

        it('returns minutes ago', () => {
            const date = new Date(Date.now() - 5 * 60 * 1000);
            expect(formatTimeAgo(date.toISOString())).toBe('5 mins ago');
        });

        it('returns hours ago', () => {
            const date = new Date(Date.now() - 2 * 60 * 60 * 1000);
            expect(formatTimeAgo(date.toISOString())).toBe('2 hours ago');
        });

        it('returns days ago', () => {
            const date = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
            expect(formatTimeAgo(date.toISOString())).toBe('5d ago');
        });

        it('returns months ago', () => {
            const date = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000); // 40 days
            expect(formatTimeAgo(date.toISOString())).toBe('1mo ago');
        });

        it('returns years ago', () => {
            const date = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000); // > 1 year
            expect(formatTimeAgo(date.toISOString())).toBe('1y ago');
        });
    });

    describe('formatBytes', () => {
        it('returns 0 Bytes for 0', () => {
            expect(formatBytes(0)).toBe('0 Bytes');
        });

        it('formats KB correctly', () => {
            expect(formatBytes(1024)).toBe('1 KB');
        });

        it('formats MB correctly', () => {
            expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.5 MB');
        });
    });

    describe('getLanguageColor', () => {
        it('returns default color for unknown language', () => {
            expect(getLanguageColor('UnknownLang')).toBe('#6b7280');
        });
    });

    describe('daysSinceLastCommit', () => {
        it('returns null when no commit data is available', () => {
            expect(daysSinceLastCommit({})).toBeNull();
            expect(daysSinceLastCommit({ lastCommitAt: null })).toBeNull();
        });

        it('returns null on invalid date', () => {
            expect(daysSinceLastCommit({ lastCommitAt: 'not-a-date' })).toBeNull();
        });

        it('returns 0 for a commit today', () => {
            expect(daysSinceLastCommit({ lastCommitAt: new Date().toISOString() })).toBe(0);
        });

        it('uses lastCommitAt when present', () => {
            const date = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
            expect(daysSinceLastCommit({ lastCommitAt: date })).toBe(45);
        });

        it('falls back to pushedAt when lastCommitAt is missing', () => {
            const date = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
            expect(daysSinceLastCommit({ pushedAt: date })).toBe(10);
        });
    });

    describe('isStale', () => {
        const old = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();

        it('returns false when no commit data', () => {
            expect(isStale({ activityStatus: 'abandoned' })).toBe(false);
        });

        it('returns false for an active repo', () => {
            expect(isStale({ lastCommitAt: old, activityStatus: 'active' })).toBe(false);
        });

        it('returns true for an inactive or abandoned repo', () => {
            expect(isStale({ lastCommitAt: old, activityStatus: 'inactive' })).toBe(true);
            expect(isStale({ lastCommitAt: old, activityStatus: 'abandoned' })).toBe(true);
        });

        it('returns false when the status is unknown', () => {
            expect(isStale({ lastCommitAt: old })).toBe(false);
        });
    });
});

describe('parseLocalDate', () => {
  it('reads a calendar date as local midnight, not UTC', () => {
    const date = parseLocalDate('2026-12-02');
    expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([2026, 11, 2, 0]);
  });

  it('falls back to Date parsing for full timestamps', () => {
    expect(parseLocalDate('2026-12-02T21:26:16.035Z').toISOString()).toBe('2026-12-02T21:26:16.035Z');
  });
});

describe('describeLines', () => {
    it('is empty until the item has been counted', () => {
        expect(describeLines({ loc: 1200 })).toBe('');
        expect(describeLines(null)).toBe('');
    });

    it('lists code lines by language and every line by kind of file', () => {
        const text = describeLines({
            loc: 1500,
            totalLines: 5010800,
            locBreakdown: {
                languages: {
                    TypeScript: { files: 10, code: 1200 },
                    Python: { files: 2, code: 300 },
                    JSON: { files: 945, code: 0, other: 4926403 },
                },
                classes: { data: 4926403, code: 2000, generated: 11711, docs: 0 },
            },
        });
        expect(text).toBe([
            `Code lines (no blanks or comments): ${(1500).toLocaleString()} — TypeScript ${(1200).toLocaleString()}, Python 300`,
            `All lines: ${(5010800).toLocaleString()} — data ${(4926403).toLocaleString()}, generated ${(11711).toLocaleString()}, code ${(2000).toLocaleString()}`,
        ].join('\n'));
    });
});
