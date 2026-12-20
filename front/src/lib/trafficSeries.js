// Pure helpers for the traffic and popularity trend charts. Days are 'YYYY-MM-DD' (UTC).

export function addDays(day, n) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + n);
    return date.toISOString().slice(0, 10);
}

export const todayUtc = () => new Date().toISOString().slice(0, 10);

/** How many days GitHub can take to report traffic. */
export const TRAFFIC_LAG_DAYS = 3;

const TRAFFIC_COUNTS = ['views', 'views_unique', 'clones', 'clones_unique'];
const isEmptyDay = (row) => TRAFFIC_COUNTS.every((key) => !Number(row[key] ?? 0));

/**
 * One entry per day from the first recorded day to `end`, with `key` filled in.
 * A day without a row between two recorded days is 0. Days after the last
 * reported one are null: GitHub has not reported them yet (it lags behind,
 * and they fill in at the next sync), which is not the same as no traffic.
 * Days before the first record stay out: they are unknown too.
 *
 * Repos without traffic come back from GitHub as zeros up to today, while the
 * busy ones stop at the last day GitHub has processed. So recent days without
 * any traffic at all (no views nor clones, within TRAFFIC_LAG_DAYS of `end`)
 * count as not reported yet, rather than letting those zeros pass for a quiet day.
 */
export function denseDaily(rows, key, end = todayUtc()) {
    if (!rows?.length) return [];
    const sorted = [...rows].sort((a, b) => (a.day < b.day ? -1 : 1));
    const byDay = new Map(sorted.map((row) => [row.day, Number(row[key] ?? 0)]));
    const lagStart = addDays(end, -TRAFFIC_LAG_DAYS);
    let lastIndex = sorted.length - 1;
    while (lastIndex > 0 && sorted[lastIndex].day >= lagStart && isEmptyDay(sorted[lastIndex])) lastIndex--;
    const last = sorted[lastIndex].day;
    const out = [];
    for (let day = sorted[0].day; day <= end; day = addDays(day, 1)) {
        out.push({ day, value: day > last ? null : byDay.get(day) ?? 0 });
    }
    return out;
}

/** The last day of a dense series with a reported value, or null. */
export function lastReportedDay(series) {
    for (let i = series.length - 1; i >= 0; i--) if (series[i].value !== null) return series[i].day;
    return null;
}

/** Trailing average over `window` points; null until a full window of reported values is available. */
export function rollingAverage(values, window = 7) {
    return values.map((_, i) => {
        if (i < window - 1) return null;
        const slice = values.slice(i - window + 1, i + 1);
        if (slice.some((value) => value === null || value === undefined)) return null;
        return Math.round((slice.reduce((sum, value) => sum + value, 0) / window) * 10) / 10;
    });
}

/**
 * Sum of the last complete `window` days against the `window` days before them.
 * The window ends yesterday (today is partial), or on the last day GitHub
 * reported when that is earlier, so days not reported yet do not count as zero.
 * `pct` is null without a base to compare to.
 */
export function periodChange(series, window = 7, today = todayUtc()) {
    const sumBetween = (from, to) => series
        .filter((point) => point.day >= from && point.day <= to)
        .reduce((sum, point) => sum + (point.value ?? 0), 0);
    const yesterday = addDays(today, -1);
    const reported = lastReportedDay(series);
    const end = reported && reported < yesterday ? reported : yesterday;
    const current = sumBetween(addDays(end, -(window - 1)), end);
    const previous = sumBetween(addDays(end, -(2 * window - 1)), addDays(end, -window));
    const covered = series.length > 0 && series[0].day <= addDays(end, -(2 * window - 1));
    let pct = null;
    if (covered && previous > 0) pct = Math.round(((current - previous) / previous) * 100);
    else if (covered && current === 0) pct = 0; // nothing in either week: no change, not unknown
    return { current, previous, pct, end };
}
