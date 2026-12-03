import type { AppConfig } from '../../config';
import type { CiStatusInput } from '../../application/ports/storage';
import { getOctokit } from './client';

/** One thing that reports on the default branch: a workflow's latest run, another app's check, or a commit status. */
export interface CiCheck {
  name: string;
  /** Collapsed state: what the check says about the branch. */
  state: 'failure' | 'pending' | 'success' | 'ignored';
  url: string | null;
  at: string | null;
}

export interface BranchCiStatus extends CiStatusInput {
  /** Name of the check that decided the status (the failing one, when one fails). */
  name: string | null;
}

const FAILED = new Set(['failure', 'timed_out', 'startup_failure', 'action_required']);

/** State of a workflow run or check run, from its status and conclusion. */
export function checkState(status: string | null | undefined, conclusion: string | null | undefined): CiCheck['state'] {
  if (status && status !== 'completed') return 'pending';
  if (conclusion === 'success') return 'success';
  return FAILED.has(conclusion ?? '') ? 'failure' : 'ignored';  // neutral, skipped, cancelled, stale
}

/** State of a classic commit status (Vercel, Netlify, ...). */
export function statusState(state: string | null | undefined): CiCheck['state'] {
  if (state === 'success') return 'success';
  if (state === 'failure' || state === 'error') return 'failure';
  return state === 'pending' ? 'pending' : 'ignored';
}

/**
 * Collapses the branch's checks into one status, the way GitHub's tick does:
 * any failure fails it, otherwise anything still running keeps it in progress,
 * otherwise it passes if something passed. Null when nothing reports.
 */
export function combineChecks(checks: CiCheck[]): BranchCiStatus {
  const pick = (state: CiCheck['state']) => checks.find((check) => check.state === state);
  const decided = pick('failure') ?? pick('pending') ?? pick('success');
  const status = { failure: 'failure', pending: 'in_progress', success: 'success' } as const;
  if (!decided) return { ci_status: null, ci_status_url: null, ci_status_run_at: null, name: null };
  return { ci_status: status[decided.state as keyof typeof status], ci_status_url: decided.url, ci_status_run_at: decided.at, name: decided.name };
}

/**
 * The CI status of `owner/repo`'s default branch:
 *  - the latest run of each active workflow on the branch, leaving out the ones
 *    GitHub runs on its own (event `dynamic`: Dependabot Updates, CodeQL default
 *    setup, Copilot), which say nothing about the code;
 *  - check runs of other apps and classic commit statuses on the branch head.
 * Null when GitHub could not be read, so a transient error does not wipe the stored status.
 */
export async function getBranchCiStatus(env: AppConfig, owner: string, repo: string): Promise<BranchCiStatus | null> {
  const octokit = getOctokit(env);
  try {
    const { data: repoData } = await octokit.request('GET /repos/{owner}/{repo}', { owner, repo });
    const branch = repoData.default_branch;
    const [runs, workflows, checkRuns, statuses] = await Promise.all([
      octokit.request('GET /repos/{owner}/{repo}/actions/runs', { owner, repo, branch, per_page: 100 }),
      octokit.request('GET /repos/{owner}/{repo}/actions/workflows', { owner, repo, per_page: 100 }),
      octokit.request('GET /repos/{owner}/{repo}/commits/{ref}/check-runs', { owner, repo, ref: branch, filter: 'latest', per_page: 100 }),
      octokit.request('GET /repos/{owner}/{repo}/commits/{ref}/status', { owner, repo, ref: branch, per_page: 100 }),
    ]);

    const active = new Set((workflows.data.workflows ?? []).filter((wf: any) => wf.state === 'active').map((wf: any) => wf.id));
    const latestByWorkflow = new Map<number, any>();
    // Runs come newest first: the first one seen per workflow is its latest.
    for (const run of runs.data.workflow_runs ?? []) {
      if (run.event === 'dynamic' || !active.has(run.workflow_id) || latestByWorkflow.has(run.workflow_id)) continue;
      latestByWorkflow.set(run.workflow_id, run);
    }

    const checks: CiCheck[] = [
      ...[...latestByWorkflow.values()].map((run) => ({
        name: run.name ?? run.path ?? 'workflow',
        state: checkState(run.status, run.conclusion),
        url: run.html_url ?? null,
        at: run.run_started_at ?? run.created_at ?? null,
      })),
      // Actions' own check runs are already counted through the workflow runs.
      ...(checkRuns.data.check_runs ?? [])
        .filter((check: any) => check.app?.slug !== 'github-actions')
        .map((check: any) => ({
          name: check.name,
          state: checkState(check.status, check.conclusion),
          url: check.html_url ?? check.details_url ?? null,
          at: check.started_at ?? null,
        })),
      ...(statuses.data.statuses ?? []).map((status: any) => ({
        name: status.context,
        state: statusState(status.state),
        url: status.target_url ?? null,
        at: status.updated_at ?? status.created_at ?? null,
      })),
    ];
    return combineChecks(checks);
  } catch (err: any) {
    // Empty repo, or no access to Actions: nothing reports on the branch.
    if (err.status === 404 || err.status === 409) return combineChecks([]);
    console.warn(`getBranchCiStatus failed for ${owner}/${repo}: ${err.message}`);
    return null;
  }
}

/** The status to store, without the check's name. */
export const toCiStatusInput = ({ name: _name, ...input }: BranchCiStatus): CiStatusInput => input;
