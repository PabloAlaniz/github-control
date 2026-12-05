import React, { useEffect, useMemo, useState } from 'react';
import {
    ComposedChart, Bar, Line, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { Card } from '../../atoms/Card';
import { Text } from '../../atoms/Text';
import { apiFetch } from '../../../lib/api';
import { cn } from '../../../lib/utils';
import { addDays, denseDaily, lastReportedDay, periodChange, rollingAverage, todayUtc } from '../../../lib/trafficSeries';
import {
    CHART_GRID_STROKE, chartTick, CHART_TOOLTIP_STYLE, CHART_TOOLTIP_LABEL_STYLE, CHART_LEGEND_STYLE,
} from '../../../lib/chartTheme';

const BAR_COLOR = '#93c5fd';   // blue-300
const LINE_COLOR = '#2563eb';  // blue-600

/**
 * source: where the series comes from. 'traffic' and 'stars' are daily counts
 * (bars, a 7-day average and week over week); 'popularity' is a count per
 * daily snapshot (a line and the change over the period).
 */
const METRICS = [
    { id: 'views', label: 'Views', source: 'traffic', key: 'views' },
    { id: 'views_unique', label: 'Unique visitors', source: 'traffic', key: 'views_unique' },
    { id: 'clones', label: 'Clones', source: 'traffic', key: 'clones' },
    { id: 'clones_unique', label: 'Unique cloners', source: 'traffic', key: 'clones_unique' },
    { id: 'stars', label: 'Stars', source: 'stars' },
    { id: 'forks', label: 'Forks', source: 'popularity', key: 'forks' },
    { id: 'watchers', label: 'Watchers', source: 'popularity', key: 'watchers' },
];

const formatDay = (day) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { day: '2-digit', month: 'short', timeZone: 'UTC' });

function Delta({ pct }) {
    if (pct === null) return <Text variant="muted">not enough history to compare</Text>;
    const Icon = pct > 0 ? TrendingUp : pct < 0 ? TrendingDown : Minus;
    const color = pct > 0 ? 'text-green-600' : pct < 0 ? 'text-red-600' : 'text-gray-500';
    return (
        <span className={cn('inline-flex items-center gap-1 text-sm font-medium', color)}>
            <Icon className="w-4 h-4" aria-hidden="true" />
            {pct === 0 ? 'no change' : `${pct > 0 ? '+' : ''}${pct}%`} vs the previous 7 days
        </span>
    );
}

/** Builds the chart rows and the headline numbers for one metric. */
function seriesFor(metric, history) {
    const today = todayUtc();
    if (metric.source === 'popularity') {
        const rows = history.popularity.map((row) => ({ day: row.day, total: row[metric.key] }));
        const first = rows[0]?.total ?? 0;
        const last = rows.at(-1)?.total ?? 0;
        return { kind: 'snapshot', rows, last, change: last - first, since: rows[0]?.day ?? null };
    }
    const daily = metric.source === 'stars'
        ? history.stars.map((row) => ({ day: row.day, value: row.stars }))
        : denseDaily(history.traffic, metric.key, today);
    const totals = metric.source === 'stars' ? new Map(history.stars.map((row) => [row.day, row.stars_total])) : null;
    const average = rollingAverage(daily.map((point) => point.value));
    const rows = daily.map((point, i) => ({
        day: point.day,
        value: point.value,
        average: average[i],
        total: totals?.get(point.day),
        partial: point.day === today,
    }));
    // Traffic GitHub has not reported yet (it lags behind): days after the last one it did.
    const reported = metric.source === 'traffic' ? lastReportedDay(daily) : null;
    const pending = reported && reported < addDays(today, -1) ? reported : null;
    return { kind: 'daily', rows, week: periodChange(daily, 7, today), reportedUntil: pending };
}

/**
 * How traffic and popularity evolve: pick a metric to see it per day with its
 * 7-day average, or (forks, watchers) per daily snapshot.
 * `repos` limits it to those full names; absent means every repo.
 */
export function TrafficTrend({ days, repos: only, title = 'Evolution' }) {
    const [history, setHistory] = useState(null);
    const [metricId, setMetricId] = useState('views');

    useEffect(() => {
        let active = true;
        apiFetch('/api/traffic/history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ days: Number(days), repos: only }),
        })
            .then((res) => (res?.ok ? res.json() : null))
            .then((json) => {
                if (!active) return;
                // Anything without the expected lists counts as no history.
                const ok = json && ['traffic', 'stars', 'popularity'].every((k) => Array.isArray(json[k]));
                setHistory(ok ? json : null);
            })
            .catch(() => { if (active) setHistory(null); });
        return () => { active = false; };
    }, [days, only]);

    const metric = METRICS.find((m) => m.id === metricId);
    const series = useMemo(() => (history ? seriesFor(metric, history) : null), [metric, history]);

    // Nothing recorded (or the request failed): the page is fine without this block.
    if (!history || (history.traffic.length === 0 && history.popularity.length === 0
        && !history.stars.some((d) => d.stars_total > 0))) return null;

    const empty = series.rows.length === 0;

    return (
        <Card className="p-6" aria-label="Traffic evolution">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                <Text variant="large">{title}, last {days} days</Text>
                <div className="flex flex-wrap gap-1 text-xs" role="group" aria-label="Metric">
                    {METRICS.map((m) => (
                        <button
                            key={m.id}
                            type="button"
                            onClick={() => setMetricId(m.id)}
                            aria-pressed={m.id === metricId}
                            className={cn(
                                'rounded-full px-2.5 py-1 font-medium',
                                m.id === metricId ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200',
                            )}
                        >
                            {m.label}
                        </button>
                    ))}
                </div>
            </div>

            {!empty && series.kind === 'daily' && (
                <div className="flex flex-wrap items-baseline gap-3 mb-4">
                    <Text className="text-2xl font-bold text-gray-900">{series.week.current.toLocaleString()}</Text>
                    <Text variant="muted">
                        {metric.label.toLowerCase()} {series.reportedUntil ? `in the 7 days to ${formatDay(series.reportedUntil)}` : 'in the last 7 full days'}
                    </Text>
                    <Delta pct={series.week.pct} />
                </div>
            )}
            {!empty && series.kind === 'snapshot' && (
                <div className="flex flex-wrap items-baseline gap-3 mb-4">
                    <Text className="text-2xl font-bold text-gray-900">{series.last.toLocaleString()}</Text>
                    <Text variant="muted">
                        {metric.label.toLowerCase()} now, {series.change >= 0 ? '+' : ''}{series.change} since {formatDay(series.since)}
                    </Text>
                </div>
            )}

            {empty ? (
                <Text variant="muted">Nothing recorded for {metric.label.toLowerCase()} in this period yet.</Text>
            ) : (
                <ResponsiveContainer width="100%" height={260}>
                    <ComposedChart data={series.rows}>
                        <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID_STROKE} />
                        <XAxis dataKey="day" tickFormatter={formatDay} tick={chartTick} minTickGap={24} />
                        <YAxis yAxisId="left" tick={chartTick} allowDecimals={false} />
                        {metric.source === 'stars' && (
                            <YAxis yAxisId="right" orientation="right" tick={chartTick} allowDecimals={false} />
                        )}
                        <Tooltip
                            contentStyle={CHART_TOOLTIP_STYLE}
                            labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                            labelFormatter={(day) => `${formatDay(day)}${day === todayUtc() ? ' (today, partial)' : ''}`}
                            formatter={(value, name) => [value === null || value === undefined ? 'not reported yet' : value, name]}
                        />
                        <Legend wrapperStyle={CHART_LEGEND_STYLE} />
                        {series.kind === 'daily' ? (
                            <>
                                <Bar yAxisId="left" dataKey="value" name={`${metric.label} per day`} fill={BAR_COLOR}>
                                    {series.rows.map((row) => (
                                        <Cell key={row.day} fillOpacity={row.partial ? 0.4 : 1} />
                                    ))}
                                </Bar>
                                {metric.source === 'stars' ? (
                                    <Line yAxisId="right" type="stepAfter" dataKey="total" name="Total stars" stroke={LINE_COLOR} strokeWidth={2} dot={false} />
                                ) : (
                                    <Line yAxisId="left" type="monotone" dataKey="average" name="7-day average" stroke={LINE_COLOR} strokeWidth={2} dot={false} connectNulls />
                                )}
                            </>
                        ) : (
                            <Line yAxisId="left" type="monotone" dataKey="total" name={metric.label} stroke={LINE_COLOR} strokeWidth={2} dot />
                        )}
                    </ComposedChart>
                </ResponsiveContainer>
            )}
            {series.kind === 'daily' && !empty && series.reportedUntil && (
                <Text variant="muted" className="mt-2">
                    GitHub has not reported traffic after {formatDay(series.reportedUntil)} yet: those days are left out, not counted as zero, and fill in at the next sync.
                </Text>
            )}
            {series.kind === 'snapshot' && !empty && series.rows.length < 7 && (
                <Text variant="muted" className="mt-2">
                    {metric.label} history starts with the first daily snapshot ({formatDay(series.since)}) and grows with every sync.
                </Text>
            )}
        </Card>
    );
}
