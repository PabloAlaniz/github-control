/**
 * The policy: what is expected of every repo, in one document that can be kept
 * under version control.
 *
 *   version: 1
 *   baseline:                 # repo settings every repo must have
 *     delete_branch_on_merge: true
 *   health:
 *     weights:                # how much each category counts (relative)
 *       tests: 40
 *     checks:                 # checks of your own, counted in the health score
 *       - id: codeowners
 *         label: CODEOWNERS file
 *         weight: 5
 *         files: [CODEOWNERS, .github/CODEOWNERS]
 *   alerts:
 *     stale_days: 90
 *     health_below: 40
 *     rules:                  # alerts of your own
 *       - id: low-coverage
 *         label: Coverage under 60%
 *         when: { coverage_below: 60 }
 *         priority: [high]
 *   activity:                 # repo status by days since the last commit
 *     active_days: 30         # under this: active
 *     abandoned_days: 180     # from this on: abandoned (inactive in between)
 *   attribution:              # who wrote each change (growth page)
 *     agent_trailers: [Agent]  # trailer keys naming the agent: "Agent: reviewer"
 *     branch_agents:           # branch prefix -> agent, for agents without a trailer
 *       intel/: scout
 *     ai_markers: []           # extra patterns that mark a change as AI-assisted
 *   growth:
 *     backfill_days: 365       # history fetched the first time a repo is synced
 *   delivery:                 # delivery metrics (growth page)
 *     failure_patterns: ['^Revert\b', '^hotfix']   # a change that undoes or patches another
 *   signals:
 *     openssf_scorecard: true
 *     known_vulnerabilities: true
 *     latest_versions: true
 *   dependencies:
 *     own: ['@acme/*']        # packages you publish yourself, by name pattern
 *     private: ['@acme/*']    # packages never asked about in a public registry
 *     modules:                # Python packages imported under another name
 *       acme-toolkit-lib: [acme_toolkit]
 *   templates:                # files that fix a check, opened as a pull request
 *     security:               # a standards check, or a custom check with `files`
 *       path: SECURITY.md
 *       content: |
 *         Report vulnerabilities at https://github.com/{{full_name}}/security/advisories/new
 *
 * Every section is optional: what a document leaves out keeps its default (or
 * the older single-purpose settings REPO_BASELINE, ALERT_STALE_DAYS and
 * ALERT_HEALTH_BELOW). Pure: no storage or HTTP imports.
 */
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { BASELINE_SETTINGS, baselineValues, isBaselineKey, type Baseline } from './repo-baseline';
import { DEFAULT_ATTRIBUTION, isValidPattern, type AttributionRules } from './authorship';
import { DEFAULT_DELIVERY, type DeliveryRules } from './delivery';
import { globToRegExp } from './glob';
import { DEFAULT_TEMPLATES, TemplateSchema, templateErrors, type Template } from './remediation';

export { globToRegExp };

export const HEALTH_CATEGORIES = ['ci', 'tests', 'docs', 'quality', 'hygiene', 'freshness'] as const;
export type HealthCategoryName = (typeof HEALTH_CATEGORIES)[number];

/** Points of each built-in category when nothing is configured; they add up to 100. */
export const DEFAULT_WEIGHTS: Record<HealthCategoryName, number> = {
  ci: 15, tests: 25, docs: 15, quality: 15, hygiene: 10, freshness: 20,
};

export interface CustomCheck {
  id: string;
  label: string;
  /** Points within the "custom" category. */
  weight: number;
  /** Passes when at least one of these paths exists (`*` and `**` allowed). */
  files?: string[];
  /** Passes when none of these paths exists. */
  forbidden?: string[];
  /** Limits the check to public or to private repos. */
  only?: 'public' | 'private';
}

/** The conditions a rule can watch. A rule has exactly one. */
export const RULE_CONDITIONS = [
  'check', 'coverage_below', 'ci_success_below', 'unreleased_commits_over', 'settings_drift_over', 'scorecard_below', 'eol_runtime', 'vulnerabilities_over',
  'change_failure_rate_over', 'lead_time_over_hours',
] as const;
export type RuleCondition = (typeof RULE_CONDITIONS)[number];

/** An alert rule of the policy: opens an alert for each repo where its condition holds. */
export interface AlertRule {
  id: string;
  label: string;
  /** Exactly one condition, e.g. `{ coverage_below: 60 }` or `{ check: 'codeowners' }`. */
  when: Partial<Record<RuleCondition, number | string | boolean>>;
  /** Only repos with one of these priorities ("none" for repos without one). */
  priority?: ('high' | 'medium' | 'low' | 'none')[];
  only?: 'public' | 'private';
}

export interface HealthPolicy {
  /** Relative weight per category. `custom` is the weight of the custom checks as a whole. */
  weights: Record<HealthCategoryName | 'custom', number>;
  checks: CustomCheck[];
}

export interface Policy {
  /** `{ setting: expected }` for the repo settings to enforce. */
  baseline: Record<string, boolean>;
  health: HealthPolicy;
  alerts: { staleDays: number; healthBelow: number; rules: AlertRule[] };
  /** Days since the last commit that separate active, inactive and abandoned repos. */
  activity: { activeDays: number; abandonedDays: number };
  /** How changes are attributed to agents, people and assistants. */
  attribution: AttributionRules;
  /** How much commit and pull request history the growth page keeps. */
  growth: { backfillDays: number };
  /** What counts as a failed change, for the delivery metrics. */
  delivery: DeliveryRules;
  signals: { scorecard: boolean; vulnerabilities: boolean; registry: boolean };
  /** What the dependency inventory is told about the packages. */
  dependencies: { own: string[]; private: string[]; modules: Record<string, string[]> };
  /** By check id: the file that makes it pass, written into a pull request. */
  templates: Record<string, Template>;
}

const weight = z.number().min(0).max(1000);

const CheckSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, 'id must be lowercase letters, digits, "-" or "_" (max 40)'),
  label: z.string().trim().min(1).max(80),
  weight: weight.default(5),
  files: z.array(z.string().min(1).max(200)).min(1).max(20).optional(),
  forbidden: z.array(z.string().min(1).max(200)).min(1).max(20).optional(),
  only: z.enum(['public', 'private']).optional(),
}).strict().refine((check) => !!check.files !== !!check.forbidden, 'a check needs either "files" or "forbidden"');

const percent = z.number().min(0).max(100);
const count = z.number().int().min(0).max(100000);

const RuleSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, 'id must be lowercase letters, digits, "-" or "_" (max 40)'),
  label: z.string().trim().min(1).max(80),
  when: z.object({
    check: z.string().min(1).max(40),
    coverage_below: percent,
    ci_success_below: percent,
    unreleased_commits_over: count,
    settings_drift_over: count,
    scorecard_below: z.number().min(0).max(10),
    eol_runtime: z.literal(true),
    vulnerabilities_over: count,
    change_failure_rate_over: percent,
    lead_time_over_hours: z.number().min(0).max(100000),
  }).partial().strict().refine((when) => Object.keys(when).length === 1, 'a rule needs exactly one condition'),
  priority: z.array(z.enum(['high', 'medium', 'low', 'none'])).min(1).max(4).optional(),
  only: z.enum(['public', 'private']).optional(),
}).strict();

const DocumentSchema = z.object({
  version: z.literal(1).optional(),
  baseline: z.record(z.string(), z.boolean()).optional(),
  health: z.object({
    weights: z.object({
      ci: weight, tests: weight, docs: weight, quality: weight, hygiene: weight, freshness: weight, custom: weight,
    }).partial().strict().optional(),
    checks: z.array(CheckSchema).max(30).optional(),
  }).strict().optional(),
  alerts: z.object({
    stale_days: z.number().int().min(0).max(3650),
    health_below: z.number().int().min(0).max(100),
    rules: z.array(RuleSchema).max(30),
  }).partial().strict().optional(),
  activity: z.object({
    active_days: z.number().int().min(1).max(3650),
    abandoned_days: z.number().int().min(1).max(3650),
  }).partial().strict().optional(),
  attribution: z.object({
    agent_trailers: z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,39}$/, 'a trailer key is letters, digits and "-"')).max(10),
    branch_agents: z.record(
      z.string().min(1).max(100),
      z.string().regex(/^[\w.-]{1,40}$/, 'an agent is letters, digits, ".", "_" or "-" (max 40)'),
    ),
    ai_markers: z.array(z.string().min(1).max(200)).max(20),
  }).partial().strict().optional(),
  growth: z.object({
    backfill_days: z.number().int().min(1).max(3650),
  }).partial().strict().optional(),
  delivery: z.object({
    failure_patterns: z.array(z.string().min(1).max(200)).max(20),
  }).partial().strict().optional(),
  signals: z.object({
    openssf_scorecard: z.boolean(), known_vulnerabilities: z.boolean(), latest_versions: z.boolean(),
  }).partial().strict().optional(),
  dependencies: z.object({
    own: z.array(z.string().min(1).max(200)).max(50),
    private: z.array(z.string().min(1).max(200)).max(50),
    modules: z.record(
      z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/, 'a package name is letters, digits, ".", "_" or "-"'),
      z.array(z.string().regex(/^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/, 'a module is a dotted Python name, like "acme_toolkit" or "google.auth"')).min(1).max(10),
    ).refine((modules) => Object.keys(modules).length <= 200, 'at most 200 packages'),
  }).partial().strict().optional(),
  templates: z.record(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, 'a template is named after a check id'), TemplateSchema)
    .refine((templates) => Object.keys(templates).length <= 30, 'at most 30 templates')
    .optional(),
}).strict();

export type PolicyDocument = z.infer<typeof DocumentSchema>;

export interface ParsedPolicy {
  document: PolicyDocument | null;
  /** Why the text is not a usable policy; empty when it is. */
  errors: string[];
}

/** Reads a policy document written in YAML (JSON is YAML too). */
export function parsePolicyDocument(text: string): ParsedPolicy {
  if (!text.trim()) return { document: {}, errors: [] };
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error: any) {
    return { document: null, errors: [`Not valid YAML: ${String(error?.message ?? error).split('\n')[0]}`] };
  }
  if (raw === null || raw === undefined) return { document: {}, errors: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { document: null, errors: ['The policy must be a mapping of sections'] };

  const parsed = DocumentSchema.safeParse(raw);
  const errors = parsed.success ? [] : parsed.error.issues.map((issue) => {
    const path = issue.path.join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });

  const document = parsed.success ? parsed.data : null;
  for (const key of Object.keys(document?.baseline ?? {})) {
    if (!isBaselineKey(key)) {
      errors.push(`baseline.${key}: not a setting the baseline can enforce (${BASELINE_SETTINGS.map((s) => s.key).join(', ')})`);
    }
  }
  const ids = (document?.health?.checks ?? []).map((check) => check.id);
  for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index))) {
    errors.push(`health.checks: the id "${id}" is used more than once`);
  }
  const rules = document?.alerts?.rules ?? [];
  const ruleIds = rules.map((rule) => rule.id);
  for (const id of new Set(ruleIds.filter((id, index) => ruleIds.indexOf(id) !== index))) {
    errors.push(`alerts.rules: the id "${id}" is used more than once`);
  }
  for (const rule of rules) {
    if (rule.when.check !== undefined && !ids.includes(rule.when.check)) {
      errors.push(`alerts.rules.${rule.id}: there is no check "${rule.when.check}" in health.checks`);
    }
  }
  const activity = buildActivity(document?.activity);
  if (activity.activeDays >= activity.abandonedDays) {
    errors.push(`activity: active_days (${activity.activeDays}) must be less than abandoned_days (${activity.abandonedDays})`);
  }
  for (const pattern of document?.delivery?.failure_patterns ?? []) {
    if (!isValidPattern(pattern)) errors.push(`delivery.failure_patterns: "${pattern}" is not a valid regular expression`);
  }
  for (const [id, template] of Object.entries(document?.templates ?? {})) {
    errors.push(...templateErrors(id, template, (document?.health?.checks ?? []) as CustomCheck[]));
  }
  for (const marker of document?.attribution?.ai_markers ?? []) {
    if (!isValidPattern(marker)) errors.push(`attribution.ai_markers: "${marker}" is not a valid regular expression`);
  }
  return errors.length > 0 ? { document: null, errors } : { document, errors };
}

export const DEFAULT_ACTIVITY: Policy['activity'] = { activeDays: 30, abandonedDays: 180 };

function buildActivity(activity: PolicyDocument['activity']): Policy['activity'] {
  return {
    activeDays: activity?.active_days ?? DEFAULT_ACTIVITY.activeDays,
    abandonedDays: activity?.abandoned_days ?? DEFAULT_ACTIVITY.abandonedDays,
  };
}

export const DEFAULT_GROWTH: Policy['growth'] = { backfillDays: 365 };

function buildAttribution(attribution: PolicyDocument['attribution']): AttributionRules {
  return {
    agentTrailers: attribution?.agent_trailers ?? DEFAULT_ATTRIBUTION.agentTrailers,
    branchAgents: attribution?.branch_agents ?? DEFAULT_ATTRIBUTION.branchAgents,
    aiMarkers: attribution?.ai_markers ?? DEFAULT_ATTRIBUTION.aiMarkers,
  };
}

/** What the older single-purpose settings say, used for the sections a document leaves out. */
export interface LegacySettings {
  REPO_BASELINE?: string;
  ALERT_STALE_DAYS?: string;
  ALERT_HEALTH_BELOW?: string;
}

const numberOr = (raw: string | undefined, fallback: number, max: number) => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= max ? Math.floor(value) : fallback;
};

/** The complete policy: the document where it speaks, the defaults elsewhere. */
export function buildPolicy(document: PolicyDocument, legacy: LegacySettings = {}): Policy {
  const checks = (document.health?.checks ?? []) as CustomCheck[];
  const customTotal = checks.reduce((sum, check) => sum + check.weight, 0);
  return {
    baseline: document.baseline ?? baselineValues(legacy.REPO_BASELINE),
    health: {
      // Unless told otherwise, custom checks count for what their own weights add up to.
      weights: { ...DEFAULT_WEIGHTS, custom: customTotal, ...document.health?.weights },
      checks,
    },
    alerts: {
      staleDays: document.alerts?.stale_days ?? numberOr(legacy.ALERT_STALE_DAYS, 90, 3650),
      healthBelow: document.alerts?.health_below ?? numberOr(legacy.ALERT_HEALTH_BELOW, 40, 100),
      rules: (document.alerts?.rules ?? []) as AlertRule[],
    },
    activity: buildActivity(document.activity),
    attribution: buildAttribution(document.attribution),
    growth: { backfillDays: document.growth?.backfill_days ?? DEFAULT_GROWTH.backfillDays },
    delivery: { failurePatterns: document.delivery?.failure_patterns ?? DEFAULT_DELIVERY.failurePatterns },
    signals: {
      scorecard: document.signals?.openssf_scorecard ?? false,
      vulnerabilities: document.signals?.known_vulnerabilities ?? false,
      registry: document.signals?.latest_versions ?? false,
    },
    dependencies: {
      own: document.dependencies?.own ?? [], private: document.dependencies?.private ?? [],
      modules: document.dependencies?.modules ?? {},
    },
    templates: { ...DEFAULT_TEMPLATES, ...document.templates },
  };
}

export interface PolicyConfig extends LegacySettings {
  /** The policy document (YAML). */
  POLICY?: string;
}

let cached: { key: string; policy: Policy } | null = null;

/**
 * The policy in force for a configuration. A document that does not parse is
 * ignored (the defaults apply): a typo must not take the dashboard down.
 */
export function resolvePolicy(config: PolicyConfig): Policy {
  const key = [config.POLICY, config.REPO_BASELINE, config.ALERT_STALE_DAYS, config.ALERT_HEALTH_BELOW].join('\u0000');
  if (cached?.key === key) return cached.policy;
  const { document } = parsePolicyDocument(config.POLICY ?? '');
  const policy = buildPolicy(document ?? {}, config);
  cached = { key, policy };
  return policy;
}

/** The settings baseline of a policy, with the label of each setting. */
export function policyBaseline(policy: Policy): Baseline {
  return Object.fromEntries(
    BASELINE_SETTINGS.filter((s) => s.key in policy.baseline).map((s) => [s.key, { expected: policy.baseline[s.key], label: s.label }]),
  );
}

/** The policy as a complete document, every section written out. */
export function serializePolicy(policy: Policy): string {
  return stringify({
    version: 1,
    baseline: policy.baseline,
    health: {
      weights: policy.health.weights,
      checks: policy.health.checks,
    },
    alerts: { stale_days: policy.alerts.staleDays, health_below: policy.alerts.healthBelow, rules: policy.alerts.rules },
    activity: { active_days: policy.activity.activeDays, abandoned_days: policy.activity.abandonedDays },
    attribution: {
      agent_trailers: policy.attribution.agentTrailers,
      branch_agents: policy.attribution.branchAgents,
      ai_markers: policy.attribution.aiMarkers,
    },
    growth: { backfill_days: policy.growth.backfillDays },
    delivery: { failure_patterns: policy.delivery.failurePatterns },
    signals: {
      openssf_scorecard: policy.signals.scorecard,
      known_vulnerabilities: policy.signals.vulnerabilities,
      latest_versions: policy.signals.registry,
    },
    dependencies: { own: policy.dependencies.own, private: policy.dependencies.private, modules: policy.dependencies.modules },
    templates: policy.templates,
  });
}

// ── Custom checks ───────────────────────────────────

export interface CustomCheckResult {
  id: string;
  /** null = does not apply to this repo. */
  passed: boolean | null;
}

/** Runs the custom checks against a repo's file paths. Pure. */
export function runCustomChecks(checks: CustomCheck[], repo: { paths: string[]; isPrivate: boolean }): CustomCheckResult[] {
  return checks.map((check) => {
    if (check.only && (check.only === 'private') !== repo.isPrivate) return { id: check.id, passed: null };
    const patterns = (check.files ?? check.forbidden ?? []).map(globToRegExp);
    const found = repo.paths.some((path) => patterns.some((pattern) => pattern.test(path)));
    return { id: check.id, passed: check.files ? found : !found };
  });
}
