import { describe, it, expect } from 'vitest';
import { addDays, denseDaily, periodChange, rollingAverage } from '@/lib/trafficSeries';

describe('trafficSeries', () => {
    it('fills missing days with zero from the first recorded day only', () => {
        const rows = [{ day: '2026-12-01', views: 3 }, { day: '2026-12-03', views: 5 }];
        expect(denseDaily(rows, 'views', '2026-12-04')).toEqual([
            { day: '2026-12-01', value: 3 }, { day: '2026-12-02', value: 0 },
            { day: '2026-12-03', value: 5 }, { day: '2026-12-04', value: 0 },
        ]);
        expect(denseDaily([], 'views')).toEqual([]);
    });

    it('averages over a trailing window', () => {
        expect(rollingAverage([1, 2, 3, 4], 3)).toEqual([null, null, 2, 3]);
    });

    it('compares the last complete week with the one before, leaving today out', () => {
        const today = '2026-12-15';
        const series = Array.from({ length: 15 }, (_, i) => ({ day: addDays('2026-12-01', i), value: i < 7 ? 1 : 2 }));
        // Yesterday's week (12-08..12-14) = 14, the week before (12-01..12-07) = 7; today (12-15) is ignored.
        expect(periodChange(series, 7, today)).toEqual({ current: 14, previous: 7, pct: 100 });
        // Not enough history for the previous week: no percentage.
        expect(periodChange(series.slice(3), 7, today).pct).toBeNull();
        expect(periodChange([], 7, today)).toEqual({ current: 0, previous: 0, pct: null });
        // Nothing in either week: no change.
        expect(periodChange(series.map((p) => ({ ...p, value: 0 })), 7, today).pct).toBe(0);
    });
});
