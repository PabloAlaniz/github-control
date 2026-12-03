import { describe, expect, it } from 'vitest';
import { starDaysFromWeeks } from '@back/lib/github/stars';
import { starSeries, starTotals } from '@back/services/traffic.service';

const sunday = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;

describe('star history', () => {
  it('turns GitHub weeks (newest first) into days with new stars, oldest first', () => {
    expect(starDaysFromWeeks([
      { week: sunday('2026-10-25'), total: 1, days: [0, 0, 0, 0, 0, 1, 0] },
      { week: sunday('2026-05-17'), total: 2, days: [0, 0, 0, 1, 0, 0, 1] },
      { week: sunday('2026-05-10'), total: 0, days: [0, 0, 0, 0, 0, 0, 0] },
    ])).toEqual([
      { day: '2026-05-20', stars: 1 },
      { day: '2026-05-23', stars: 1 },
      { day: '2026-10-30', stars: 1 },
    ]);
  });

  it('counts totals backwards from the current count, so removed stars do not drift', () => {
    const days = [{ day: '2026-01-01', stars: 3 }, { day: '2026-02-01', stars: 2 }];
    expect(starTotals(days, 5)).toEqual([
      { day: '2026-01-01', stars: 3, stars_total: 3 },
      { day: '2026-02-01', stars: 2, stars_total: 5 },
    ]);
    // One star was removed since: the curve ends at the real count and never goes negative.
    expect(starTotals(days, 4).map((d) => d.stars_total)).toEqual([2, 4]);
    expect(starTotals(days, 1).map((d) => d.stars_total)).toEqual([0, 1]);
  });

  it('builds one point per day across repos, carrying counts forward', () => {
    const rows = [
      { full_name: 'a', day: '2026-11-20', stars: 2, stars_total: 2 },
      { full_name: 'b', day: '2026-12-01', stars: 1, stars_total: 4 },
      { full_name: 'a', day: '2026-12-02', stars: 1, stars_total: 3 },
    ];
    expect(starSeries(rows, 2, '2026-12-03')).toEqual([
      { day: '2026-12-01', stars: 1, stars_total: 6 },
      { day: '2026-12-02', stars: 1, stars_total: 7 },
      { day: '2026-12-03', stars: 0, stars_total: 7 },
    ]);
  });
});
