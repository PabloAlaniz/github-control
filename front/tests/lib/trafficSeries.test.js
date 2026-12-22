import { describe, it, expect } from 'vitest';
import { addDays, denseDaily, lastReportedDay, periodChange, rollingAverage } from '@/lib/trafficSeries';

describe('trafficSeries', () => {
    it('fills gaps with zero, and leaves the days GitHub has not reported yet as null', () => {
        const rows = [{ day: '2026-12-01', views: 3 }, { day: '2026-12-03', views: 5 }];
        const series = denseDaily(rows, 'views', '2026-12-05');
        expect(series).toEqual([
            { day: '2026-12-01', value: 3 }, { day: '2026-12-02', value: 0 },
            { day: '2026-12-03', value: 5 }, { day: '2026-12-04', value: null }, { day: '2026-12-05', value: null },
        ]);
        expect(lastReportedDay(series)).toBe('2026-12-03');
        expect(denseDaily([], 'views')).toEqual([]);
        expect(lastReportedDay([])).toBeNull();
    });

    it('treats recent days without any traffic as not reported yet', () => {
        // Quiet repos report zeros up to today; the busy ones stop at 12-09.
        const rows = [
            { day: '2026-12-08', views: 4, clones: 9 },
            { day: '2026-12-09', views: 0, clones: 7 },
            { day: '2026-12-10', views: 0, clones: 0 },
            { day: '2026-12-11', views: 0, clones: 0 },
        ];
        const series = denseDaily(rows, 'views', '2026-12-12');
        // 12-09 had clones, so its 0 views are real; 12-10 and 12-11 are pending.
        expect(series.map((point) => point.value)).toEqual([4, 0, null, null, null]);
        expect(lastReportedDay(series)).toBe('2026-12-09');
    });

    it('keeps zero days older than the reporting lag', () => {
        const rows = [{ day: '2026-12-01', views: 2 }, { day: '2026-12-05', views: 0 }];
        expect(denseDaily(rows, 'views', '2026-12-12').slice(0, 5).map((point) => point.value)).toEqual([2, 0, 0, 0, 0]);
    });

    it('averages over a trailing window', () => {
        expect(rollingAverage([1, 2, 3, 4], 3)).toEqual([null, null, 2, 3]);
        // A window with a day not reported yet has no average.
        expect(rollingAverage([1, 2, 3, null], 3)).toEqual([null, null, 2, null]);
    });

    it('compares the last complete week with the one before, leaving today out', () => {
        const today = '2026-12-15';
        const series = Array.from({ length: 15 }, (_, i) => ({ day: addDays('2026-12-01', i), value: i < 7 ? 1 : 2 }));
        // Yesterday's week (12-08..12-14) = 14, the week before (12-01..12-07) = 7; today (12-15) is ignored.
        expect(periodChange(series, 7, today)).toEqual({ current: 14, previous: 7, pct: 100, end: '2026-12-14' });
        // Not enough history for the previous week: no percentage.
        expect(periodChange(series.slice(3), 7, today).pct).toBeNull();
        expect(periodChange([], 7, today)).toEqual({ current: 0, previous: 0, pct: null, end: '2026-12-14' });
        // Nothing in either week: no change.
        expect(periodChange(series.map((p) => ({ ...p, value: 0 })), 7, today).pct).toBe(0);
    });

    it('ends the comparison on the last day GitHub reported, instead of counting the rest as zero', () => {
        const today = '2026-12-16';
        // 12-01..12-14 reported (1 then 2 a day); 12-15 and today not reported yet.
        const series = Array.from({ length: 16 }, (_, i) => ({ day: addDays('2026-12-01', i), value: i < 7 ? 1 : i < 14 ? 2 : null }));
        expect(periodChange(series, 7, today)).toEqual({ current: 14, previous: 7, pct: 100, end: '2026-12-14' });
    });
});
