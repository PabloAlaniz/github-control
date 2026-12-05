/**
 * Fix a failing file check with a pull request: the plan says which repos lack
 * the file (from the stored signals, no GitHub calls) and what would be
 * written; applying it checks each repo on GitHub again before writing.
 */
import type { AppContext } from '../application/context';
import { resolvePolicy, type Policy } from '../domain/policy';
import {
  COMMUNITY_FILES, fileCheckState, isCommunityFileKey, pullRequestText, remediationBranch,
  renderTemplate, templateVariables, type CheckState,
} from '../domain/remediation';
import { getOctokit } from '../lib/github/client';
import { createSignalContext } from '../lib/signals';
import { syncSignals } from './signal.service';

export interface RemediableCheck {
  id: string;
  label: string;
  path: string;
  /** Repos whose last sync found the file missing. */
  missing: number;
}

export interface PlannedRepo {
  repo: string;
  /** From the last sync; null when the check was never run on the repo. */
  state: CheckState | null;
  /** The file that would be written, for the repos that lack it. */
  content?: string;
}

export interface RemediationPlan {
  check: string;
  label: string;
  path: string;
  branch: string;
  title: string;
  repos: PlannedRepo[];
}

export type ApplyReason = 'present' | 'not_applicable' | 'archived' | 'pr_open' | 'branch_exists' | 'empty' | 'gone' | 'error';

export interface ApplyResult {
  repo: string;
  created: boolean;
  number?: number;
  url?: string;
  reason?: ApplyReason;
  error?: string;
}

export class RemediationError extends Error {}

function checkLabel(policy: Policy, id: string): string {
  if (isCommunityFileKey(id)) return COMMUNITY_FILES[id].label;
  return policy.health.checks.find((check) => check.id === id)?.label ?? id;
}

/** The template of a check, or an error saying there is none. */
function templateFor(policy: Policy, id: string) {
  const template = policy.templates[id];
  if (!template) {
    const known = Object.keys(policy.templates);
    throw new RemediationError(`No template for the check "${id}". Add one under "templates" in the policy${known.length ? ` (there are: ${known.join(', ')})` : ''}`);
  }
  return template;
}

/** What the last sync says about a check in a repo, from the stored signals. */
function storedState(id: string, signals: Map<string, Record<string, any>>, repo: string): CheckState | null {
  const kind = isCommunityFileKey(id) ? 'standards' : 'policy';
  const check = (signals.get(repo)?.[kind]?.checks as any[] | undefined)?.find((c) => (c.key ?? c.id) === id);
  if (!check) return null;
  if (check.applicable === false || (kind === 'policy' && check.passed === null)) return 'not_applicable';
  if (check.passed === null) return null;
  return check.passed ? 'passing' : 'missing';
}

async function signalsByRepo(ctx: AppContext, id: string) {
  const records = await ctx.storage.signals.listSignals(isCommunityFileKey(id) ? 'standards' : 'policy');
  const byRepo = new Map<string, Record<string, any>>();
  for (const record of records) byRepo.set(record.full_name, { ...byRepo.get(record.full_name), [record.kind]: record.data });
  return byRepo;
}

/** The checks that have a template, with how many repos fail each one. */
export async function listRemediableChecks(ctx: AppContext): Promise<RemediableCheck[]> {
  const policy = resolvePolicy(ctx.config);
  const active = (await ctx.storage.repos.listRepos()).map((row) => row.full_name as string);
  const result: RemediableCheck[] = [];
  for (const [id, template] of Object.entries(policy.templates)) {
    const signals = await signalsByRepo(ctx, id);
    result.push({
      id,
      label: checkLabel(policy, id),
      path: template.path,
      missing: active.filter((repo) => storedState(id, signals, repo) === 'missing').length,
    });
  }
  return result;
}

/** Dry run: which repos lack the file and what each one would get. Changes nothing, calls nothing. */
export async function planRemediation(ctx: AppContext, id: string, only?: string[]): Promise<RemediationPlan> {
  const policy = resolvePolicy(ctx.config);
  const template = templateFor(policy, id);
  const rows = await ctx.storage.repos.listRepos();
  const signals = await signalsByRepo(ctx, id);
  const wanted = only ? new Set(only) : null;

  const repos = rows
    .filter((row) => !wanted || wanted.has(row.full_name))
    .map((row): PlannedRepo => {
      const state = storedState(id, signals, row.full_name);
      return {
        repo: row.full_name,
        state,
        ...(state === 'missing' && {
          content: renderTemplate(template.content, templateVariables(row.full_name, row.default_branch ?? 'main')),
        }),
      };
    })
    // Lacking the file first, then the unknown ones, then the rest.
    .sort((a, b) => rank(a.state) - rank(b.state) || a.repo.localeCompare(b.repo));

  const label = checkLabel(policy, id);
  return { check: id, label, path: template.path, branch: remediationBranch(id), title: pullRequestText(id, label, template.path).title, repos };
}

/** UTF-8 text as base64, without Node's Buffer (the app also runs on Workers). */
function toBase64(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const rank = (state: CheckState | null) => (state === 'missing' ? 0 : state === null ? 1 : state === 'passing' ? 2 : 3);

/**
 * Opens one pull request per repo with the file of the check's template.
 * Each repo is checked on GitHub first: it is skipped when it is archived, the
 * file is there by now, the check does not apply, or a pull request (or branch)
 * from an earlier run already exists.
 */
export async function applyRemediation(ctx: AppContext, id: string, repos: string[]): Promise<ApplyResult[]> {
  const policy = resolvePolicy(ctx.config);
  const template = templateFor(policy, id);
  const label = checkLabel(policy, id);
  const octokit = getOctokit(ctx.config);
  const branch = remediationBranch(id);
  const results: ApplyResult[] = [];

  for (const fullName of repos) {
    const [owner, repo] = fullName.split('/');
    const skip = (reason: ApplyReason, extra: Partial<ApplyResult> = {}) =>
      results.push({ repo: fullName, created: false, reason, ...extra });
    try {
      const signalCtx = createSignalContext(octokit, owner, repo);
      const info = await signalCtx.repoInfo();
      if (info.archived) { skip('archived'); continue; }

      const paths = await signalCtx.tree();
      if (paths.length === 0) { skip('empty'); continue; }
      const state = fileCheckState(id, policy.health.checks, {
        paths, isPrivate: info.private === true, license: info.license?.spdx_id ?? null,
      });
      if (state === 'passing') { skip('present'); continue; }
      if (state !== 'missing') { skip('not_applicable'); continue; }

      const { data: open } = await octokit.pulls.list({ owner, repo, state: 'open', head: `${owner}:${branch}`, per_page: 1 });
      if (open.length > 0) { skip('pr_open', { number: open[0].number, url: open[0].html_url }); continue; }

      // A branch left from an earlier pull request that was closed: that answer stands.
      const existing = await octokit.git.getRef({ owner, repo, ref: `heads/${branch}` }).then(() => true, (err: any) => {
        if (err?.status === 404) return false;
        throw err;
      });
      if (existing) { skip('branch_exists'); continue; }

      const base = info.default_branch;
      const { data: head } = await octokit.git.getRef({ owner, repo, ref: `heads/${base}` });
      await octokit.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: head.object.sha });

      const text = pullRequestText(id, label, template.path);
      const content = renderTemplate(template.content, templateVariables(fullName, base));
      await octokit.repos.createOrUpdateFileContents({
        owner, repo, branch, path: template.path, message: text.message,
        content: toBase64(content),
      });
      const { data: pull } = await octokit.pulls.create({ owner, repo, base, head: branch, title: text.title, body: text.body });
      results.push({ repo: fullName, created: true, number: pull.number, url: pull.html_url });
    } catch (err: any) {
      if (err?.status === 404) skip('gone');
      else skip('error', { error: err?.message ?? 'unknown error' });
    }
  }

  // The new pull requests belong in the inbox.
  for (const result of results.filter((r) => r.created)) {
    const [owner, repo] = result.repo.split('/');
    await syncSignals(ctx, owner, repo, ['inbox']).catch(() => null);
  }
  return results;
}
