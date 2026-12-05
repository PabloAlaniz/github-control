import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Bot, Clock, Cpu, GitMerge, Rocket, ShieldAlert, Sparkles, TrendingUp, Undo2 } from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { DashboardLayout } from '../components/templates/DashboardLayout';
import { Card } from '../components/atoms/Card';
import { Text } from '../components/atoms/Text';
import { Select } from '../components/atoms/Select';
import { SidebarPanel } from '../components/organisms/SidebarPanel';
import { SavedViews } from '../components/molecules/SavedViews';
import { useGithubData } from '../hooks';
import { useRepoFilters } from '../hooks/useRepoFilters';
import { useSavedViews } from '../hooks/useSavedViews';
import { apiFetch } from '../lib/api';
import { isInboxView } from '../lib/inbox';
import { cycleGroups, EMPTY_GROUP_FILTER } from '../lib/groupFilter';
import {
  DEFAULT_VIEW_STATE, parseViewState, serializeViewState, writeViewQueryToUrl,
} from '../lib/viewState';
import {
  CHART_GRID_STROKE, chartTick, CHART_TOOLTIP_STYLE, CHART_TOOLTIP_LABEL_STYLE, CHART_LEGEND_STYLE,
} from '../lib/chartTheme';

/** Who wrote the code, from most to least machine. Blues for AI, grays for the rest. */
export const CLASSES = [
  { key: 'autonomous', label: 'Autonomous agents', color: '#1447e6' },
  { key: 'assisted', label: 'AI-assisted', color: '#7ea6ff' },
  { key: 'manual', label: 'By hand', color: '#99a1af' },
  { key: 'bot', label: 'Bots', color: '#d1d5dc' },
];

const PERIODS = [7, 30, 90, 180, 365];

const number = (value) => (value ?? 0).toLocaleString('en-US');
const percent = (value) => (value === null || value === undefined ? '—' : `${value}%`);
const hours = (value) => {
  if (value === null || value === undefined) return '—';
  return value < 48 ? `${value} h` : `${Math.round(value / 24)} d`;
};

/** "+3.2 pts" against the period before; nothing when either side has no data. */
function pointsChange(current, previous) {
  if (current === null || previous === null || current === undefined || previous === undefined) return null;
  const diff = Math.round((current - previous) * 10) / 10;
  return `${diff >= 0 ? '+' : ''}${diff} pts vs previous period`;
}

function Kpi({ icon: Icon, label, value, note }) {
  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center gap-2">
        <Icon className="h-4 w-4 text-gray-500" aria-hidden="true" />
        <Text size="sm" className="text-gray-500">{label}</Text>
      </div>
      <Text size="2xl" weight="bold">{value}</Text>
      {note && <Text size="sm" className="mt-1 text-gray-500">{note}</Text>}
    </Card>
  );
}

function Table({ title, caption, columns, rows, rowKey, empty }) {
  return (
    <Card className="p-6">
      <Text size="lg" weight="semibold">{title}</Text>
      {caption && <Text size="sm" className="mb-3 text-gray-500">{caption}</Text>}
      {rows.length === 0 ? (
        <Text size="sm" className="text-gray-500">{empty}</Text>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-gray-500">
                {columns.map((col) => (
                  <th key={col.label} scope="col" className={`py-2 pr-4 font-medium ${col.numeric ? 'text-right' : ''}`}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={rowKey(row)} className="border-b border-gray-100 last:border-0">
                  {columns.map((col) => (
                    <td key={col.label} className={`py-2 pr-4 ${col.numeric ? 'text-right tabular-nums' : ''} ${col.mono ? 'font-mono' : ''}`}>
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** DORA's performance bands. */
const BANDS = {
  elite: { label: 'Elite', className: 'bg-green-50 text-green-700 border-green-200' },
  high: { label: 'High', className: 'bg-blue-50 text-blue-700 border-blue-200' },
  medium: { label: 'Medium', className: 'bg-amber-50 text-amber-700 border-amber-200' },
  low: { label: 'Low', className: 'bg-red-50 text-red-700 border-red-200' },
};

function BandBadge({ band }) {
  if (!band) return null;
  return (
    <span className={`ml-2 inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-medium align-middle ${BANDS[band].className}`} title="DORA performance band">
      {BANDS[band].label}
    </span>
  );
}

function DeliveryKpi({ icon: Icon, label, value, band, note }) {
  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center gap-2">
        <Icon className="h-4 w-4 text-gray-500" aria-hidden="true" />
        <Text size="sm" className="text-gray-500">{label}</Text>
      </div>
      <Text size="2xl" weight="bold">{value}<BandBadge band={band} /></Text>
      {note && <Text size="sm" className="mt-1 text-gray-500">{note}</Text>}
    </Card>
  );
}

/** "+4 vs previous period", for a count or a rate; nothing when either side has no data. */
function change(current, previous, unit = '') {
  if (current === null || previous === null || current === undefined || previous === undefined) return null;
  const diff = Math.round((current - previous) * 10) / 10;
  return `${diff >= 0 ? '+' : ''}${diff}${unit} vs previous period`;
}

/**
 * Delivery metrics in the style of DORA, from the same history and filter as
 * the rest of the page: changes landed, lead time, failed changes, time to restore.
 */
export function DeliverySection({ days, repoFilter }) {
  const [delivery, setDelivery] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    setError(null);
    apiFetch('/api/delivery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: Number(days), repos: repoFilter }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (active) setDelivery(typeof data?.current?.changes === 'number' ? data : null);
      })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [days, repoFilter]);

  const chartData = useMemo(() => (delivery?.series ?? []).map((point) => ({
    ...point,
    succeeded: point.changes - point.failures,
    label: new Date(`${point.date}T00:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  })), [delivery]);

  if (error) return <Text size="sm" className="text-gray-500">Could not load the delivery metrics: {error}</Text>;
  if (!delivery) return null;
  const { current, previous, bands } = delivery;

  return (
    <section aria-labelledby="delivery-heading" className="space-y-4">
      <div>
        <Text id="delivery-heading" size="xl" weight="bold">Delivery</Text>
        <Text size="sm" className="text-gray-500">
          DORA's four keys from the history: a change is a merged pull request or a commit pushed to the default branch; bots are left out.
        </Text>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <DeliveryKpi
          icon={Rocket}
          label="Changes per week"
          value={current.perWeek.toLocaleString('en-US')}
          band={bands.frequency}
          note={`${number(current.changes)} changes · ${change(current.changes, previous.changes) ?? 'no previous period'}`}
        />
        <DeliveryKpi
          icon={Clock}
          label="Lead time (open to merge)"
          value={hours(current.leadTimeHours)}
          band={bands.leadTime}
          note={current.merged > 0 ? `median of ${number(current.merged)} pull requests` : 'no pull requests merged'}
        />
        <DeliveryKpi
          icon={ShieldAlert}
          label="Change failure rate"
          value={percent(current.failureRate)}
          band={bands.failureRate}
          note={`${number(current.failures)} reverts or hotfixes${change(current.failureRate, previous.failureRate, ' pts') ? ` · ${change(current.failureRate, previous.failureRate, ' pts')}` : ''}`}
        />
        <DeliveryKpi
          icon={Undo2}
          label="Time to restore"
          value={hours(current.restoreHours)}
          band={bands.restore}
          note={current.reverts > 0 ? `median from a change to its revert (${number(current.reverts)})` : 'no revert names what it undoes'}
        />
      </div>

      {current.changes > 0 && (
        <Card className="p-6">
          <Text size="lg" weight="semibold">Changes {delivery.bucket === 'week' ? 'per week' : 'per day'}</Text>
          <Text size="sm" className="mb-4 text-gray-500">Landed on the default branch; reverts and hotfixes apart</Text>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID_STROKE} vertical={false} />
              <XAxis dataKey="label" tick={chartTick} minTickGap={16} />
              <YAxis tick={chartTick} allowDecimals={false} width={40} />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} labelStyle={CHART_TOOLTIP_LABEL_STYLE} />
              <Legend wrapperStyle={CHART_LEGEND_STYLE} />
              <Bar dataKey="succeeded" name="Changes" stackId="changes" fill="#7ea6ff" isAnimationActive={false} />
              <Bar dataKey="failures" name="Reverts and hotfixes" stackId="changes" fill="#e7000b" isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
      )}

      <Table
        title="Delivery by repository"
        rows={delivery.repos}
        rowKey={(row) => row.full_name}
        empty="No changes landed in this period."
        columns={[
          { label: 'Repository', mono: true, render: (r) => r.full_name },
          { label: 'Changes', numeric: true, render: (r) => number(r.changes) },
          { label: 'Per week', numeric: true, render: (r) => r.perWeek.toLocaleString('en-US') },
          { label: 'Lead time', numeric: true, render: (r) => hours(r.leadTimeHours) },
          { label: 'Failure rate', numeric: true, render: (r) => percent(r.failureRate) },
          { label: 'Time to restore', numeric: true, render: (r) => hours(r.restoreHours) },
        ]}
      />
    </section>
  );
}

export function GrowthPage() {
  const [days, setDays] = useState('30');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const {
    repos, groups, loading: reposLoading, fetchAll, createGroup, deleteGroup, addRepoToGroup,
  } = useGithubData();
  const {
    repoFilters, setRepoFilters, healthFilter, setHealthFilter, priorityFilter, setPriorityFilter,
    applyFilters, baseRepos, visibleRepos, languages, uncheckedHealthCount,
  } = useRepoFilters(repos);
  useEffect(() => { fetchAll(); }, [fetchAll]);

  const viewQuery = useMemo(
    () => serializeViewState({ tab: 'default', repoFilters, healthFilter, priorityFilter }),
    [repoFilters, healthFilter, priorityFilter],
  );
  useEffect(() => { writeViewQueryToUrl(viewQuery); }, [viewQuery]);
  const { views: savedViews, saveView, deleteView } = useSavedViews();

  const repoKey = useMemo(() => visibleRepos.map((r) => r.fullName).sort().join('\n'), [visibleRepos]);
  const repoFilter = useMemo(
    () => (repos.length === 0 ? undefined : (repoKey ? repoKey.split('\n') : [])),
    [repos.length, repoKey],
  );

  useEffect(() => {
    if (reposLoading) return undefined;
    if (repoFilter && repoFilter.length === 0) {
      setReport(null);
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError(null);
    apiFetch('/api/growth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: Number(days), repos: repoFilter }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (active) setReport(data);
      })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [days, repoFilter, reposLoading]);

  const chartData = useMemo(() => (report?.series ?? []).map((point) => ({
    ...point,
    label: new Date(`${point.date}T00:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  })), [report]);

  const merged = report ? CLASSES.reduce((sum, c) => sum + report.pullRequests[c.key].merged, 0) : 0;
  const aiMerged = report ? report.pullRequests.autonomous.merged + report.pullRequests.assisted.merged : 0;

  const sidebar = (
    <SidebarPanel
      activeTab="default"
      repoFilters={repoFilters}
      onRepoFilterChange={setRepoFilters}
      healthFilter={healthFilter}
      onHealthFilterChange={(e) => setHealthFilter(e.target.value)}
      priorityFilter={priorityFilter}
      onPriorityFilterChange={(e) => setPriorityFilter(e.target.value)}
      languages={languages}
      uncheckedHealthCount={uncheckedHealthCount}
      groups={groups}
      repos={baseRepos}
      groupFilter={repoFilters.groups}
      onCycleGroup={(value) => setRepoFilters((prev) => ({ ...prev, groups: cycleGroups(prev.groups, value) }))}
      onResetGroups={() => setRepoFilters((prev) => ({ ...prev, groups: EMPTY_GROUP_FILTER }))}
      onCreateGroup={createGroup}
      onDeleteGroup={deleteGroup}
      onAddToGroup={addRepoToGroup}
      views={(
        <SavedViews
          views={savedViews.filter((view) => !isInboxView(view))}
          currentQuery={viewQuery}
          onApply={(view) => applyFilters(parseViewState(view.query))}
          onSave={saveView}
          onDelete={deleteView}
          onReset={() => applyFilters(DEFAULT_VIEW_STATE)}
        />
      )}
    />
  );

  const hasData = report && report.current.commits + report.previous.commits > 0;

  return (
    <DashboardLayout
      sidebar={sidebar}
      stats={(
        <div className="space-y-4">
          <header className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <Text size="2xl" weight="bold">Growth</Text>
              <Text size="sm" className="text-gray-500">
                Who wrote the code: autonomous agents, people with AI assistants, people by hand, bots
                {repoFilter && ` · ${repoFilter.length} of ${repos.length} repos in the current filter`}
              </Text>
            </div>
            <Select aria-label="Period" value={days} onChange={(e) => setDays(e.target.value)} className="w-32">
              {PERIODS.map((d) => <option key={d} value={String(d)}>{d} days</option>)}
            </Select>
          </header>

          {loading ? (
            <div className="py-12 text-center"><Text className="text-gray-500">Loading growth…</Text></div>
          ) : error ? (
            <Card className="p-8 text-center">
              <AlertCircle className="mx-auto mb-4 h-12 w-12 text-gray-400" aria-hidden="true" />
              <Text size="lg" weight="semibold">Could not load the growth report</Text>
              <Text className="text-gray-500">{error}</Text>
            </Card>
          ) : repoFilter && repoFilter.length === 0 ? (
            <Card className="p-8 text-center">
              <Text size="lg" weight="semibold" className="mb-2">No repos match the current filter</Text>
              <Text className="text-gray-500">Change the filters in the sidebar to see their growth.</Text>
            </Card>
          ) : !hasData ? (
            <Card className="p-8 text-center">
              <AlertCircle className="mx-auto mb-4 h-12 w-12 text-gray-400" aria-hidden="true" />
              <Text size="lg" weight="semibold" className="mb-2">No commit history yet</Text>
              <Text className="text-gray-500">
                The history of each repo is fetched during the sync, a few pages at a time. Run a sync, or wait for the next one.
              </Text>
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                <Kpi
                  icon={Sparkles}
                  label="Written with AI"
                  value={percent(report.current.aiShare)}
                  note={pointsChange(report.current.aiShare, report.previous.aiShare)}
                />
                <Kpi
                  icon={Cpu}
                  label="By autonomous agents"
                  value={percent(report.current.autonomousShare)}
                  note={pointsChange(report.current.autonomousShare, report.previous.autonomousShare)}
                />
                <Kpi
                  icon={TrendingUp}
                  label="Lines changed"
                  value={number(report.current.lines)}
                  note={`${report.current.net >= 0 ? '+' : ''}${number(report.current.net)} net · ${number(report.current.commits)} commits`}
                />
                <Kpi
                  icon={GitMerge}
                  label="Pull requests merged"
                  value={number(merged)}
                  note={merged > 0 ? `${Math.round((aiMerged / merged) * 100)}% by agents or with AI` : null}
                />
              </div>

              <Card className="p-6">
                <Text size="lg" weight="semibold">Lines changed {report.bucket === 'week' ? 'per week' : 'per day'}</Text>
                <Text size="sm" className="mb-4 text-gray-500">Added plus deleted, on the default branch, by who wrote them</Text>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID_STROKE} vertical={false} />
                    <XAxis dataKey="label" tick={chartTick} minTickGap={16} />
                    <YAxis tick={chartTick} tickFormatter={(v) => v.toLocaleString('en-US')} width={56} />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                      formatter={(value, name) => [number(value), name]}
                    />
                    <Legend wrapperStyle={CHART_LEGEND_STYLE} />
                    {CLASSES.map((c) => (
                      <Bar key={c.key} dataKey={c.key} name={c.label} stackId="lines" fill={c.color} isAnimationActive={false} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </Card>

              <DeliverySection days={days} repoFilter={repoFilter} />

              <Table
                title="Agents"
                caption="Changes signed by an agent (trailer or branch rule in the policy)"
                empty="No agent signed a change in this period. Agents are named by a trailer such as “Agent: reviewer” or by the branch rules in the policy."
                rows={report.agents}
                rowKey={(row) => row.agent}
                columns={[
                  { label: 'Agent', mono: true, render: (r) => r.agent },
                  { label: 'Lines', numeric: true, render: (r) => number(r.lines) },
                  { label: 'Commits', numeric: true, render: (r) => number(r.commits) },
                  { label: 'PRs opened', numeric: true, render: (r) => number(r.opened) },
                  { label: 'Merged', numeric: true, render: (r) => number(r.merged) },
                  { label: 'Closed unmerged', numeric: true, render: (r) => number(r.closedUnmerged) },
                  { label: 'Merge rate', numeric: true, render: (r) => percent(r.mergeRate) },
                  { label: 'Time to merge', numeric: true, render: (r) => hours(r.medianHoursToMerge) },
                ]}
              />

              <Table
                title="Repositories"
                rows={report.repos}
                rowKey={(row) => row.full_name}
                empty="No commits in this period."
                columns={[
                  { label: 'Repository', mono: true, render: (r) => r.full_name },
                  { label: 'Lines', numeric: true, render: (r) => number(r.lines) },
                  { label: 'Net', numeric: true, render: (r) => `${r.net >= 0 ? '+' : ''}${number(r.net)}` },
                  { label: 'Commits', numeric: true, render: (r) => number(r.commits) },
                  { label: 'With AI', numeric: true, render: (r) => percent(r.aiShare) },
                  { label: 'Autonomous', numeric: true, render: (r) => percent(r.autonomousShare) },
                ]}
              />

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Table
                  title="People"
                  caption="Work of an agent or a bot is credited to whoever merged it"
                  rows={report.people}
                  rowKey={(row) => row.login}
                  empty="No commits by people in this period."
                  columns={[
                    { label: 'Person', mono: true, render: (r) => r.login },
                    { label: 'Lines', numeric: true, render: (r) => number(r.lines) },
                    { label: 'With AI', numeric: true, render: (r) => percent(r.aiShare) },
                    { label: 'Time to merge', numeric: true, render: (r) => hours(r.medianHoursToMerge) },
                  ]}
                />
                <Table
                  title="Models"
                  caption="Named in Co-Authored-By trailers"
                  rows={report.models}
                  rowKey={(row) => row.model}
                  empty="No commit names a model in this period."
                  columns={[
                    { label: 'Model', render: (r) => (<span className="inline-flex items-center gap-1.5"><Bot className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />{r.model}</span>) },
                    { label: 'Lines', numeric: true, render: (r) => number(r.lines) },
                    { label: 'Commits', numeric: true, render: (r) => number(r.commits) },
                  ]}
                />
              </div>
            </>
          )}
        </div>
      )}
    />
  );
}
