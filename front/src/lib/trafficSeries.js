// Pure helpers for the traffic and popularity trend charts. Days are 'YYYY-MM-DD' (UTC).

export function addDays(day, n) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + n);
    return date.toISOString().slice(0, 10);
}

export const todayUtc = () => new Date().toISOString().slice(0, 10);

/**
 * One entry per day from the first recorded day to `end`, with `key` filled in
 * (0 for a day without a row). Days before the first record stay out: they are
 * unknown, not zero.
 */
export function denseDaily(rows, key, end = todayUtc()) {
    if (!rows?.length) return [];
    const byDay = new Map(rows.map((row) => [row.day, Number(row[key] ?? 0)]));
    const out = [];
    for (let day = rows[0].day; day <= end; day = addDays(day, 1)) out.push({ day, value: byDay.get(day) ?? 0 });
    return out;
}

/** Trailing average over `window` points; null until a full window is available. */
export function rollingAverage(values, window = 7) {
    let sum = 0;
    return values.map((value, i) => {
        sum += value;
        if (i >= window) sum -= values[i - window];
        return i >= window - 1 ? Math.round((sum / window) * 10) / 10 : null;
    });
}

/**
 * Sum of the last complete `window` days (today is partial, so it is left out)
 * against the `window` days before them. `pct` is null without a base to compare to.
 */
export function periodChange(series, window = 7, today = todayUtc()) {
    const sumBetween = (from, to) => series
        .filter((point) => point.day >= from && point.day <= to)
        .reduce((sum, point) => sum + point.value, 0);
    const end = addDays(today, -1);
    const current = sumBetween(addDays(end, -(window - 1)), end);
    const previous = sumBetween(addDays(end, -(2 * window - 1)), addDays(end, -window));
    const covered = series.length > 0 && series[0].day <= addDays(end, -(2 * window - 1));
    let pct = null;
    if (covered && previous > 0) pct = Math.round(((current - previous) / previous) * 100);
    else if (covered && current === 0) pct = 0; // nothing in either week: no change, not unknown
    return { current, previous, pct };
}
