import type { AppContext } from '../application/context';
import type { SignalRecord } from '../application/ports/storage';
import { policyBaseline, resolvePolicy } from '../domain/policy';
import { getOctokit } from '../lib/github/client';
import { refreshRuntimes } from '../lib/signals/runtimes';
import { SIGNAL_COLLECTORS, SIGNAL_KINDS, createSignalContext, type SignalKind, type SignalData } from '../lib/signals';

export type SignalSyncResult =
  | { kind: SignalKind; ok: true; data: SignalData }
  | { kind: SignalKind; ok: false; error: string };

/**
 * Runs the requested collectors for a repo and stores each result.
 * Kinds fail independently: a 403 on one does not stop the others.
 * Returns null when the repo is not in the store.
 */
export async function syncSignals(
  ctx: AppContext,
  owner: string,
  repo: string,
  kinds: SignalKind[] = SIGNAL_KINDS,
): Promise<SignalSyncResult[] | null> {
  const fullName = `${owner}/${repo}`;
  const policy = resolvePolicy(ctx.config);
  const signalCtx = createSignalContext(
    getOctokit(ctx.config), owner, repo, policyBaseline(policy),
    {
      checks: policy.health.checks, scorecard: policy.signals.scorecard, vulnerabilities: policy.signals.vulnerabilities,
      registry: policy.signals.registry, privatePackages: policy.dependencies.private,
    },
  );
  const results: SignalSyncResult[] = [];

  for (const kind of kinds) {
    try {
      const data = await SIGNAL_COLLECTORS[kind](signalCtx);
      const saved = await ctx.storage.signals.upsertSignal(fullName, kind, data);
      if (!saved) return null;
      results.push({ kind, ok: true, data });
    } catch (err: any) {
      console.warn(`Signal ${kind} failed for ${fullName}: ${err.message}`);
      results.push({ kind, ok: false, error: err.message ?? 'unknown error' });
    }
  }
  return results;
}

export type SignalsByKind = Record<string, Record<string, unknown>>;

/**
 * Groups records as `{ full_name: { kind: { ...data, checked_at } } }`.
 * With `summary`, the `items` list of each signal is left out: by convention
 * that key holds the long detail, which listings do not need. `graph` is
 * always left out.
 */
export function groupSignals(records: SignalRecord[], { summary = false } = {}): Map<string, SignalsByKind> {
  const byRepo = new Map<string, SignalsByKind>();
  for (const record of records) {
    // Only what a signal sync collects: other stored kinds (`usage`) are read where they are needed.
    if (!(SIGNAL_KINDS as string[]).includes(record.kind)) continue;
    const signals = byRepo.get(record.full_name) ?? {};
    // `graph` (the tree of a lockfile) is only read by what works on it: it is in no listing, and not in the detail either.
    const { items, graph, ...rest } = record.data;
    // Runtimes are worked out again from what was read, so chips, cards and alerts agree with the inventory between syncs.
    if (record.kind === 'dependencies' && Array.isArray(rest.runtimes)) rest.runtimes = refreshRuntimes(rest.runtimes);
    signals[record.kind] = { ...(summary ? rest : { ...rest, ...(items === undefined ? {} : { items }) }), checked_at: record.checked_at };
    byRepo.set(record.full_name, signals);
  }
  return byRepo;
}
