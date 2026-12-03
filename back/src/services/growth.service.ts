/**
 * The growth report: how much code changed and who wrote it (autonomous
 * agents, people with AI assistants, people by hand, bots), across repos.
 *
 * Built from stored history only (growth-sync fills it). Changes are
 * classified here, with the attribution rules of the policy in force, so a
 * change of the rules applies to the whole history at once.
 */
import type { AppContext } from '../application/context';
import type { CommitRecord, PullRequestRecord } from '../application/ports/storage';
import {
  AUTHORSHIP_CLASSES, classifyChange, compileRules, isAgentAuthor, isBotLogin,
  type AuthorshipClass, type CompiledRules,
} from '../domain/authorship';
import { resolvePolicy } from '../domain/policy';

export interface GrowthOptions {
  days: number;
  repos?: string[];
  now?: Date;
}

type ClassCounts = Record<AuthorshipClass, number>;

export interface GrowthPoint extends ClassCounts {
  /** First day of the bucket, 'YYYY-MM-DD'. */
  date: string;
  /** Lines added minus lines deleted. */
  net: number;
}

export interface PeriodTotals {
  commits: number;
  /** Lines added plus lines deleted. */
  lines: number;
  net: number;
  linesByClass: ClassCounts;
  commitsByClass: ClassCounts;
  /** Share of lines touched by autonomous agents and by AI-assisted people, 0–100; null without changes. */
  autonomousShare: number | null;
  aiShare: number | null;
}

export interface PullStats {
  opened: number;
  merged: number;
  closedUnmerged: number;
  open: number;
  /** Merged out of those already merged or closed, 0–100. */
  mergeRate: number | null;
  medianHoursToMerge: number | null;
}

export interface AgentRow extends PullStats {
  agent: string;
  commits: number;
  lines: number;
}

export interface PersonRow {
  login: string;
  commits: number;
  lines: number;
  aiShare: number | null;
  medianHoursToMerge: number | null;
}

export interface RepoRow {
  full_name: string;
  commits: number;
  lines: number;
  net: number;
  autonomousShare: number | null;
  aiShare: number | null;
}

export interface GrowthReport {
  days: number;
  since: string;
  bucket: 'day' | 'week';
  current: PeriodTotals;
  previous: PeriodTotals;
  series: GrowthPoint[];
  pullRequests: Record<AuthorshipClass, PullStats>;
  agents: AgentRow[];
  models: { model: string; commits: number; lines: number }[];
  people: PersonRow[];
  repos: RepoRow[];
}

const DAY = 86_400_000;

const zero = (): ClassCounts => ({ autonomous: 0, assisted: 0, manual: 0, bot: 0 });
const share = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 1000) / 10 : null);
const touched = (c: { additions: number; deletions: number }) => c.additions + c.deletions;

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value * 10) / 10;
}

interface Classified<T> { record: T; class: AuthorshipClass; agent: string | null; model: string | null; person: string | null }

/** The person behind a change: its author, or whoever merged it when an agent or a bot wrote it. */
function personOf(login: string | null, name: string | null, isBot: boolean, mergedBy: string | null): string | null {
  const machine = isBot || isBotLogin(login) || isAgentAuthor({ authorLogin: login, authorName: name });
  if (machine) return mergedBy && !isBotLogin(mergedBy) ? mergedBy : null;
  return login ?? name;
}

export function classifyCommit(commit: CommitRecord, rules: CompiledRules): Classified<CommitRecord> {
  const result = classifyChange({
    message: commit.message, branch: commit.branch, prText: commit.pr_text,
    authorLogin: commit.author_login, authorName: commit.author_name, authorIsBot: commit.author_is_bot,
  }, rules);
  const person = result.class === 'bot' ? null : personOf(commit.author_login, commit.author_name, commit.author_is_bot, commit.merged_by);
  return { record: commit, ...result, person };
}

export function classifyPull(pull: PullRequestRecord, rules: CompiledRules): Classified<PullRequestRecord> {
  const result = classifyChange({
    message: pull.commit_messages, branch: pull.branch, prText: pull.pr_text,
    authorLogin: pull.author_login, authorName: pull.author_name, authorIsBot: pull.author_is_bot,
  }, rules);
  const person = result.class === 'bot' ? null : personOf(pull.author_login, pull.author_name, pull.author_is_bot, null);
  return { record: pull, ...result, person };
}

function totals(commits: Classified<CommitRecord>[]): PeriodTotals {
  const linesByClass = zero();
  const commitsByClass = zero();
  let net = 0;
  for (const c of commits) {
    linesByClass[c.class] += touched(c.record);
    commitsByClass[c.class] += 1;
    net += c.record.additions - c.record.deletions;
  }
  const lines = AUTHORSHIP_CLASSES.reduce((sum, k) => sum + linesByClass[k], 0);
  return {
    commits: commits.length, lines, net, linesByClass, commitsByClass,
    autonomousShare: share(linesByClass.autonomous, lines),
    aiShare: share(linesByClass.autonomous + linesByClass.assisted, lines),
  };
}

const hoursToMerge = (p: PullRequestRecord) =>
  (p.merged_at ? (new Date(p.merged_at).getTime() - new Date(p.opened_at).getTime()) / 3_600_000 : null);

function pullStats(pulls: PullRequestRecord[]): PullStats {
  const merged = pulls.filter((p) => p.state === 'merged');
  const closedUnmerged = pulls.filter((p) => p.state === 'closed').length;
  return {
    opened: pulls.length,
    merged: merged.length,
    closedUnmerged,
    open: pulls.filter((p) => p.state === 'open').length,
    mergeRate: share(merged.length, merged.length + closedUnmerged),
    medianHoursToMerge: median(merged.map(hoursToMerge).filter((h): h is number => h !== null)),
  };
}

function groupBy<T>(items: T[], key: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === null) continue;
    groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  return groups;
}

/** Monday of the ISO week of a 'YYYY-MM-DD' day. */
function weekOf(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function series(commits: Classified<CommitRecord>[], since: Date, now: Date, bucket: 'day' | 'week'): GrowthPoint[] {
  const keyOf = (day: string) => (bucket === 'week' ? weekOf(day) : day);
  const points = new Map<string, GrowthPoint>();
  // Every bucket of the period, so quiet days show as zero rather than gaps.
  for (let t = since.getTime(); t <= now.getTime(); t += DAY) {
    const key = keyOf(new Date(t).toISOString().slice(0, 10));
    if (!points.has(key)) points.set(key, { date: key, net: 0, ...zero() });
  }
  for (const c of commits) {
    const point = points.get(keyOf(c.record.committed_at.slice(0, 10)));
    if (!point) continue;
    point[c.class] += touched(c.record);
    point.net += c.record.additions - c.record.deletions;
  }
  return [...points.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export async function buildGrowth(ctx: AppContext, options: GrowthOptions): Promise<GrowthReport> {
  const now = options.now ?? new Date();
  const days = options.days;
  const since = new Date(now.getTime() - days * DAY);
  const previousSince = new Date(now.getTime() - 2 * days * DAY);
  const rules = compileRules(resolvePolicy(ctx.config).attribution);

  const [allCommits, allPulls] = await Promise.all([
    ctx.storage.growth.listCommits({ since: previousSince.toISOString(), repos: options.repos }),
    ctx.storage.growth.listPullRequests({ since: since.toISOString(), repos: options.repos }),
  ]);
  const classified = allCommits.map((c) => classifyCommit(c, rules));
  const sinceIso = since.toISOString();
  const current = classified.filter((c) => c.record.committed_at >= sinceIso);
  const previous = classified.filter((c) => c.record.committed_at < sinceIso);
  const pulls = allPulls.filter((p) => p.opened_at >= sinceIso).map((p) => classifyPull(p, rules));

  const pullRequests = Object.fromEntries(AUTHORSHIP_CLASSES.map((k) => [
    k, pullStats(pulls.filter((p) => p.class === k).map((p) => p.record)),
  ])) as Record<AuthorshipClass, PullStats>;

  const commitsByAgent = groupBy(current, (c) => c.agent);
  const pullsByAgent = groupBy(pulls, (p) => p.agent);
  const agents: AgentRow[] = [...new Set([...commitsByAgent.keys(), ...pullsByAgent.keys()])].map((agent) => {
    const mine = commitsByAgent.get(agent) ?? [];
    return {
      agent,
      commits: mine.length,
      lines: mine.reduce((sum, c) => sum + touched(c.record), 0),
      ...pullStats((pullsByAgent.get(agent) ?? []).map((p) => p.record)),
    };
  }).sort((a, b) => b.lines - a.lines || b.opened - a.opened || (a.agent < b.agent ? -1 : 1));

  const models = [...groupBy(current, (c) => c.model).entries()].map(([model, list]) => ({
    model, commits: list.length, lines: list.reduce((sum, c) => sum + touched(c.record), 0),
  })).sort((a, b) => b.lines - a.lines || (a.model < b.model ? -1 : 1));

  const pullsByPerson = groupBy(pulls, (p) => p.person);
  const people: PersonRow[] = [...groupBy(current, (c) => c.person).entries()].map(([login, list]) => {
    const t = totals(list);
    const merged = (pullsByPerson.get(login) ?? []).map((p) => p.record);
    return {
      login, commits: t.commits, lines: t.lines, aiShare: t.aiShare,
      medianHoursToMerge: median(merged.map(hoursToMerge).filter((h): h is number => h !== null)),
    };
  }).sort((a, b) => b.lines - a.lines || (a.login < b.login ? -1 : 1));

  const repos: RepoRow[] = [...groupBy(current, (c) => c.record.full_name).entries()].map(([full_name, list]) => {
    const t = totals(list);
    return { full_name, commits: t.commits, lines: t.lines, net: t.net, autonomousShare: t.autonomousShare, aiShare: t.aiShare };
  }).sort((a, b) => b.lines - a.lines || (a.full_name < b.full_name ? -1 : 1));

  const bucket = days > 90 ? 'week' : 'day';
  return {
    days,
    since: sinceIso,
    bucket,
    current: totals(current),
    previous: totals(previous),
    series: series(current, since, now, bucket),
    pullRequests,
    agents,
    models,
    people,
    repos,
  };
}
