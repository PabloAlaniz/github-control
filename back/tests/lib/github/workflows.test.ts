import { describe, it, expect, vi, beforeEach } from 'vitest';

const request = vi.fn();

vi.mock('@back/lib/github/client', () => ({
  getOctokit: () => ({ request }),
}));

import { combineChecks, checkState, statusState, getBranchCiStatus, type CiCheck } from '@back/lib/github/workflows';

const check = (state: CiCheck['state'], name = state): CiCheck => ({ name, state, url: `u-${name}`, at: `at-${name}` });

describe('workflows.checkState / statusState', () => {
  it('collapses runs and check runs', () => {
    expect(checkState('completed', 'success')).toBe('success');
    for (const conclusion of ['failure', 'timed_out', 'startup_failure', 'action_required']) expect(checkState('completed', conclusion)).toBe('failure');
    for (const conclusion of ['neutral', 'skipped', 'cancelled', 'stale', null]) expect(checkState('completed', conclusion)).toBe('ignored');
    expect(checkState('in_progress', null)).toBe('pending');
    expect(checkState('queued', null)).toBe('pending');
  });

  it('collapses classic commit statuses', () => {
    expect(statusState('success')).toBe('success');
    expect(statusState('failure')).toBe('failure');
    expect(statusState('error')).toBe('failure');
    expect(statusState('pending')).toBe('pending');
  });
});

describe('workflows.combineChecks', () => {
  it('is null when nothing reports', () => {
    expect(combineChecks([])).toEqual({ ci_status: null, ci_status_url: null, ci_status_run_at: null, name: null });
    expect(combineChecks([check('ignored')]).ci_status).toBeNull();
  });

  it('passes when everything passed, ignoring skipped checks', () => {
    expect(combineChecks([check('success', 'CI'), check('ignored')])).toEqual({ ci_status: 'success', ci_status_url: 'u-CI', ci_status_run_at: 'at-CI', name: 'CI' });
  });

  it('fails when any check failed, pointing at the failing one', () => {
    expect(combineChecks([check('success'), check('pending'), check('failure', 'Deploy')])).toMatchObject({ ci_status: 'failure', ci_status_url: 'u-Deploy', name: 'Deploy' });
  });

  it('is in progress while something runs and nothing failed', () => {
    expect(combineChecks([check('success'), check('pending')]).ci_status).toBe('in_progress');
  });
});

describe('workflows.getBranchCiStatus', () => {
  const routes = (data: Record<string, any>) => request.mockImplementation(async (route: string) => {
    const key = Object.keys(data).find((k) => route.endsWith(k));
    if (!key) throw new Error(`unexpected ${route}`);
    if (data[key] instanceof Error) throw data[key];
    return { data: data[key] };
  });
  const run = (workflow_id: number, conclusion: string, extra: Record<string, unknown> = {}) => ({
    workflow_id, name: `wf-${workflow_id}`, event: 'push', status: 'completed', conclusion,
    html_url: `run-${workflow_id}-${conclusion}`, run_started_at: '2026-12-01T00:00:00Z', ...extra,
  });
  const base = (overrides: Record<string, any> = {}) => ({
    '/{repo}': { default_branch: 'main' },
    '/actions/runs': { workflow_runs: [] },
    '/actions/workflows': { workflows: [1, 2, 50].map((id) => ({ id, state: 'active' })) },
    '/check-runs': { check_runs: [] },
    '/status': { statuses: [] },
    ...overrides,
  });

  beforeEach(() => vi.clearAllMocks());

  it('ignores a failing Dependabot Updates run that is the most recent on the branch', async () => {
    routes(base({ '/actions/runs': { workflow_runs: [
      run(50, 'failure', { event: 'dynamic', name: 'Dependabot Updates' }),
      run(1, 'success'),
      run(2, 'success'),
    ] } }));
    expect(await getBranchCiStatus({} as any, 'o', 'r')).toMatchObject({ ci_status: 'success' });
    expect(request).toHaveBeenCalledWith('GET /repos/{owner}/{repo}/actions/runs', expect.objectContaining({ branch: 'main' }));
  });

  it('takes the latest run of each workflow, so a newer success elsewhere does not hide a failing CI', async () => {
    routes(base({ '/actions/runs': { workflow_runs: [
      run(2, 'success'),
      run(1, 'failure'),
      run(1, 'success'),  // older: superseded by the failure above
    ] } }));
    expect(await getBranchCiStatus({} as any, 'o', 'r')).toMatchObject({ ci_status: 'failure', ci_status_url: 'run-1-failure', name: 'wf-1' });
  });

  it('forgets workflows that are no longer active', async () => {
    routes(base({
      '/actions/runs': { workflow_runs: [run(1, 'success'), run(3, 'failure')] },
    }));
    expect((await getBranchCiStatus({} as any, 'o', 'r'))!.ci_status).toBe('success');
  });

  it('counts other apps\' check runs and classic statuses on the head, not Actions\' own check runs', async () => {
    routes(base({
      '/actions/runs': { workflow_runs: [run(1, 'success')] },
      '/check-runs': { check_runs: [{ name: 'Dependabot', status: 'completed', conclusion: 'failure', app: { slug: 'github-actions' } }] },
      '/status': { statuses: [{ context: 'Vercel', state: 'pending', target_url: 'vercel' }] },
    }));
    expect(await getBranchCiStatus({} as any, 'o', 'r')).toMatchObject({ ci_status: 'in_progress', ci_status_url: 'vercel', name: 'Vercel' });

    routes(base({ '/check-runs': { check_runs: [{ name: 'Codecov', status: 'completed', conclusion: 'failure', html_url: 'cov', app: { slug: 'codecov' } }] } }));
    expect(await getBranchCiStatus({} as any, 'o', 'r')).toMatchObject({ ci_status: 'failure', name: 'Codecov' });
  });

  it('is an empty status when the repo has nothing to read (404)', async () => {
    routes(base({ '/actions/runs': Object.assign(new Error('Not Found'), { status: 404 }) }));
    expect((await getBranchCiStatus({} as any, 'o', 'r'))!.ci_status).toBeNull();
  });

  it('is null on other errors, so the stored status is kept', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    routes(base({ '/{repo}': Object.assign(new Error('Boom'), { status: 500 }) }));
    expect(await getBranchCiStatus({} as any, 'o', 'r')).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
