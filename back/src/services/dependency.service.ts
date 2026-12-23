import type { AppContext } from '../application/context';
import type { SignalRecord } from '../application/ports/storage';
import { globToRegExp, resolvePolicy } from '../domain/policy';
import { canonicalName, majorOf } from '../lib/signals/manifests';
import { packageKey, simulateRemoval, type ImpactRow, type LockGraph } from '../lib/signals/lockgraph';
import { refreshRuntimes } from '../lib/signals/runtimes';
import { compareVersions } from '../lib/signals/vulnerabilities';
import type { ImportReader } from '../lib/usage/imports';
import { importKind, indexUsage, isToolPackage, moduleMap, pypiModules, MAX_USAGE_ROWS, type ImportKind, type ModuleMap, type PackageImports, type UsageRow } from '../lib/usage/resolve';

interface Usage {
  repo: string; version: string; major: string | null; scope: string; manifest: string; resolved: string[];
  /**
   * What the repo's code imports of it, and what that says (`kind`): the product imports it, only its tests do,
   * it is tooling nobody imports, or nothing does. Null when its files were not read yet, or the ecosystem's imports are not read.
   */
  imports: (PackageImports & { kind: ImportKind }) | null;
  /** Major versions behind the registry's latest. Null when that is not known. */
  behind: number | null;
  /**
   * What it adds to the repo's dependency tree: the packages it brings, itself included, and the ones only it
   * brings (`exclusive`), which removing it would take off. Null when the repo's lockfiles do not record the tree.
   */
  tree: { brings: number; exclusive: number } | null;
}

type LockRow = [ecosystem: string, name: string, version: string];

const ECOSYSTEMS = ['npm', 'pypi', 'go', 'cargo', 'rubygems', 'maven', 'nuget', 'composer'];

/** `repo \n ecosystem \n name` → the versions that repo's lockfiles pin for it. */
function resolvedVersions(locks: SignalRecord[]): Map<string, string[]> {
  const byPackage = new Map<string, string[]>();
  for (const record of locks) {
    for (const [ecosystem, name, version] of (record.data.items ?? []) as LockRow[]) {
      const key = `${record.full_name}\n${ecosystem}\n${canonicalName(ecosystem, name)}`;
      byPackage.set(key, [...(byPackage.get(key) ?? []), version]);
    }
  }
  return byPackage;
}

/** The repos a read covers: every repo the dashboard lists, or those of them that `only` names. */
function scopeOf(repos: Record<string, any>[], only?: string[]): Set<string> {
  const listed = repos.map((repo) => repo.full_name as string);
  if (!only) return new Set(listed);
  const wanted = new Set(only);
  return new Set(listed.filter((name) => wanted.has(name)));
}

/** `repo \n ecosystem \n name` → what the dependency brings into that repo's tree, from its lockfiles. */
function treeImpacts(locks: SignalRecord[]): Map<string, { brings: number; exclusive: number }> {
  const byPackage = new Map<string, { brings: number; exclusive: number }>();
  for (const record of locks) {
    for (const [ecosystem, name, brings, exclusive] of ((record.data.graph as { impact?: ImpactRow[] } | null)?.impact ?? [])) {
      byPackage.set(`${record.full_name}\n${ecosystem}\n${canonicalName(ecosystem, name)}`, { brings, exclusive });
    }
  }
  return byPackage;
}

/**
 * Cross-repo inventory built from the `dependencies` signal of active repos:
 * which packages are used, by which repo and at what version, plus the
 * runtimes each repo declares. `only` limits it to some of them.
 */
export async function buildDependencyInventory(ctx: AppContext, now: Date = new Date(), only?: string[]) {
  return (await gatherInventory(ctx, now, only)).inventory;
}

/** The inventory, with the signals it was built from for whoever asks more of them. */
async function gatherInventory(ctx: AppContext, now: Date, only?: string[]) {
  const [records, repos, locks, usage, registry] = await Promise.all([
    ctx.storage.signals.listSignals('dependencies'),
    ctx.storage.repos.listRepos(),
    ctx.storage.signals.listSignals('lockfile'),
    ctx.storage.signals.listSignals('usage'),
    ctx.storage.signals.listSignals('registry'),
  ]);
  const policy = resolvePolicy(ctx.config);
  const latest = latestVersions(registry);
  const resolved = resolvedVersions(locks);
  const impacts = treeImpacts(locks);
  const ownPatterns = policy.dependencies.own.map(globToRegExp);
  const active = scopeOf(repos, only);
  const synced = records.filter((record) => active.has(record.full_name));
  const modules = knownModules(synced, policy.dependencies.modules);
  const importsOf = new Map(usage.map((record) => {
    const rows = (record.data.items ?? []) as UsageRow[];
    // A list cut at its limit says nothing of the modules it left out.
    return [record.full_name, indexUsage(rows, modules, record.data.truncated === true || rows.length >= MAX_USAGE_ROWS, (record.data.readers ?? []) as ImportReader[])];
  }));
  const today = now.toISOString().slice(0, 10);

  const packages = new Map<string, { ecosystem: string; name: string; spellings: Set<string>; implicitIn: Set<string>; usages: Usage[] }>();
  for (const record of synced) {
    for (const item of (record.data.items ?? []) as Record<string, any>[]) {
      // One package however each repo spells it: `typing_extensions` is `typing-extensions`.
      const key = `${item.ecosystem}\n${canonicalName(item.ecosystem, item.name)}`;
      const entry = packages.get(key) ?? {
        ecosystem: item.ecosystem, name: item.ecosystem === 'pypi' ? canonicalName('pypi', item.name) : item.name,
        spellings: new Set<string>(), implicitIn: new Set<string>(), usages: [] as Usage[],
      };
      entry.spellings.add(item.name);
      if (item.implicit === true) entry.implicitIn.add(record.full_name);
      const newest = latest.get(key);
      entry.usages.push({
        behind: newest ? majorsBehind(item.major ?? null, newest.latest) : null,
        repo: record.full_name, version: item.version, major: item.major ?? null,
        scope: item.scope, manifest: item.manifest,
        resolved: resolved.get(`${record.full_name}\n${item.ecosystem}\n${canonicalName(item.ecosystem, item.name)}`) ?? [],
        imports: withKind(importsOf.get(record.full_name)?.(item.ecosystem, item.name, item.modules) ?? null),
        tree: impacts.get(`${record.full_name}\n${key}`) ?? null,
      });
      packages.set(key, entry);
    }
  }

  const lockedRepos = locks.filter((record) => active.has(record.full_name) && record.data.total > 0);
  const inventory = {
    repos_synced: synced.length,
    /** Repos with a lockfile, and how many pinned packages they add up to. */
    locked: { repos: lockedRepos.length, packages: lockedRepos.reduce((sum, record) => sum + (Number(record.data.total) || 0), 0) },
    /** Whether the policy asks the registries for latest versions, and how many repos were asked about. */
    latest_versions: {
      enabled: policy.signals.registry,
      repos_checked: registry.filter((record) => active.has(record.full_name) && record.data.enabled === true).length,
    },
    packages: [...packages.values()]
      .map((pkg) => {
        classifyImports(pkg.ecosystem, pkg.name, pkg.usages, pkg.implicitIn);
        const majors = [...new Set(pkg.usages.map((u) => u.major).filter((m): m is string => !!m))].sort();
        return {
          ecosystem: pkg.ecosystem,
          name: pkg.name,
          /** Published by the owner of the dashboard, as the policy's `dependencies.own` says. */
          own: ownPatterns.some((pattern) => pattern.test(pkg.name) || [...pkg.spellings].some((spelling) => pattern.test(spelling))),
          repo_count: new Set(pkg.usages.map((u) => u.repo)).size,
          majors,
          divergent: majors.length > 1,
          /** Every distinct way the repos declare it: `^18.2.0`, `>=18`. */
          specs: [...new Set(pkg.usages.map((u) => u.version))].sort(),
          /** Every distinct version the lockfiles pin for it, oldest first. */
          resolved_versions: [...new Set(pkg.usages.flatMap((u) => u.resolved))].sort(compareVersions),
          imports: totalImports(pkg.usages),
          /** What removing it everywhere would take off the trees of the repos whose lockfiles record one (`repos`). Null when none does. */
          tree: totalTree(pkg.usages),
          /** What the public registry serves by default. Null when it was not asked, or does not know the package. */
          latest: latest.get(`${pkg.ecosystem}\n${canonicalName(pkg.ecosystem, pkg.name)}`) ?? null,
          usages: pkg.usages,
        };
      })
      // Most shared first.
      .sort((a, b) => b.repo_count - a.repo_count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    // Worked out again here, so a change in how declarations are read shows without a new sync.
    runtimes: synced.flatMap((record) =>
      refreshRuntimes(record.data.runtimes).map((status) => ({
        repo: record.full_name,
        ...status,
        /** Past the end of life of the newest release it runs or, when that is not known, of the newest the declaration allows. Null when not known, or the declaration is all there is and sets no upper limit. */
        eol: status.eolDate ? status.eolDate <= today : null,
        /** The oldest of several releases is past its end of life: one it also runs, or one a range still allows. */
        min_eol: status.minEolDate ? status.minEolDate <= today : null,
      }))),
  };
  return { inventory, locks, usage, active };
}

/**
 * The modules of the Python packages whose name does not give them away: what
 * the repos that publish a package say of it (`provides`), and over that what
 * the policy says.
 */
function knownModules(records: SignalRecord[], policyModules: Record<string, string[]>): ModuleMap {
  const provided = records.flatMap((record) => ((record.data.provides ?? []) as Record<string, any>[])
    .filter((pkg) => pkg.ecosystem === 'pypi' && typeof pkg.name === 'string' && Array.isArray(pkg.modules))
    .map((pkg): [string, string[]] => {
      const found = pkg.modules.map((module: unknown) => String(module).toLowerCase());
      // Folders found in a repo that are not what its name says may not be the package at all: they add to the name, they do not replace it.
      const named = pypiModules(pkg.name);
      return [pkg.name, found.some((module: string) => named.includes(module)) ? found : [...found, ...named]];
    }));
  return moduleMap([...provided, ...Object.entries(policyModules)]);
}

interface Latest { latest: string; major: string | null; published_at: string | null; deprecated: string | null }

/** `ecosystem \n name` → what the registries said, from whichever repo was asked last. */
function latestVersions(records: SignalRecord[]): Map<string, Latest> {
  const byPackage = new Map<string, Latest>();
  const oldestFirst = [...records].sort((a, b) => String(a.checked_at).localeCompare(String(b.checked_at)));
  for (const record of oldestFirst) {
    for (const item of (record.data.items ?? []) as Record<string, any>[]) {
      byPackage.set(`${item.ecosystem}\n${canonicalName(item.ecosystem, item.name)}`, {
        latest: item.latest, major: majorOf(item.latest), published_at: item.published_at ?? null, deprecated: item.deprecated ?? null,
      });
    }
  }
  return byPackage;
}

/**
 * How many major versions a declaration is behind the latest one: 0 when it is
 * on it. Before 1.0 every minor counts as one step, whatever the distance.
 * Null when the declaration names no version.
 */
export function majorsBehind(declared: string | null, latest: string): number | null {
  const newest = majorOf(latest);
  if (!declared || !newest) return null;
  const [have, want] = [parseInt(declared, 10), parseInt(newest, 10)];
  if (have !== want) return Math.max(0, want - have);
  if (have >= 1) return 0;
  // Both before 1.0: "0.110" against "0.115".
  return Number(declared.split('.')[1] ?? 0) < Number(newest.split('.')[1] ?? 0) ? 1 : 0;
}

const withKind = (imports: PackageImports | null) => (imports ? { ...imports, kind: 'none' as ImportKind } : null);

/**
 * Says what the imports of each repo mean for a package. Finding none is
 * expected of tooling: a package of that kind, one the repo only declares for
 * development, or one that works there without being named (`implicitIn`).
 */
function classifyImports(ecosystem: string, name: string, usages: Usage[], implicitIn: Set<string>): void {
  const tool = isToolPackage(ecosystem, name);
  const prodRepos = new Set(usages.filter((usage) => usage.scope !== 'dev').map((usage) => usage.repo));
  for (const usage of usages) {
    if (usage.imports) usage.imports.kind = importKind(usage.imports, tool || implicitIn.has(usage.repo) || !prodRepos.has(usage.repo));
  }
}

/**
 * What the repos import of a package, added up over the repos whose files were
 * read (`repos_read`). A repo that declares it in several manifests counts
 * once. `unused_repos` are the ones that declare it and import it nowhere,
 * tooling aside: where it may be a leftover.
 */
function totalImports(usages: Usage[]): (PackageImports & { kind: ImportKind; repos_read: number; unused_repos: number }) | null {
  const byRepo = new Map<string, NonNullable<Usage['imports']>>();
  for (const usage of usages) if (usage.imports) byRepo.set(usage.repo, usage.imports);
  if (byRepo.size === 0) return null;
  const total = { files: 0, sites: 0, test_files: 0, kind: 'none' as ImportKind, repos_read: byRepo.size, unused_repos: 0 };
  let tools = 0;
  for (const imports of byRepo.values()) {
    total.files += imports.files;
    total.sites += imports.sites;
    total.test_files += imports.test_files;
    if (imports.kind === 'none') total.unused_repos++;
    if (imports.kind === 'tool') tools++;
  }
  total.kind = importKind(total, tools === byRepo.size);
  return total;
}

/** A repo that declares the package in several manifests counts once. */
function totalTree(usages: Usage[]): { exclusive: number; repos: number } | null {
  const byRepo = new Map<string, number>();
  for (const usage of usages) if (usage.tree) byRepo.set(usage.repo, usage.tree.exclusive);
  if (byRepo.size === 0) return null;
  return { exclusive: [...byRepo.values()].reduce((sum, exclusive) => sum + exclusive, 0), repos: byRepo.size };
}

export interface RemovalSimulation {
  repo: string;
  /** False when the repo has no lockfile that records what requires what, or pins more packages than a tree is kept for: nothing can be simulated. */
  available: boolean;
  /**
   * What was asked to remove, named as it was asked, and what each is in the repo's tree: `direct` (the project asks
   * for it, so it can be removed), `transitive` (only other packages require it: removing it is not up to the repo) or `absent`.
   */
  packages: { name: string; status: 'direct' | 'transitive' | 'absent' }[];
  /** Packages the project's dependencies add up to today, and after the removal. */
  tree: number;
  remaining: number;
  /** The packages that would leave the lockfiles: the ones removed and everything only they bring. */
  removed: { ecosystem: string; name: string; version: string }[];
  /** Known vulnerabilities that would leave with them. Empty unless the policy turns the lookup on. */
  vulnerabilities: { id: string; ecosystem: string; name: string; version: string; severity: string }[];
  /** The repo pins more packages than a tree is kept for: why nothing can be simulated. */
  truncated: boolean;
}

/**
 * What would leave a repo's dependency tree if it stopped asking for the given
 * packages, all at once: each of them, and every package nothing else the
 * project asks for requires. A name is a package of whichever ecosystem of
 * the tree has one called that; `pypi:redis` names the one of an ecosystem,
 * for a repo that has a package of that name in two. Read from the tree the
 * last sync stored; nothing is installed, resolved or changed.
 */
export async function simulateDependencyRemoval(ctx: AppContext, repo: string, names: string[]): Promise<RemovalSimulation> {
  const signals = await ctx.storage.signals.getRepoSignals(repo);
  const lock = signals.find((signal) => signal.kind === 'lockfile')?.data;
  const graph = (lock?.graph ?? null) as LockGraph | null;
  const wanted = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  const keysOf = (name: string) => {
    const ecosystem = name.slice(0, Math.max(0, name.indexOf(':')));
    if (ECOSYSTEMS.includes(ecosystem)) return [packageKey(ecosystem, name.slice(ecosystem.length + 1))];
    return (graph?.ecosystems ?? []).map((known) => packageKey(known, name));
  };
  const result = removalOf(lock, signals.find((signal) => signal.kind === 'vulnerabilities')?.data, new Set(wanted.flatMap(keysOf)));
  if (!result) {
    return {
      repo, available: false, packages: wanted.map((name) => ({ name, status: 'absent' })),
      tree: 0, remaining: 0, removed: [], vulnerabilities: [], truncated: graph !== null && lock?.truncated === true,
    };
  }
  return {
    repo,
    available: true,
    packages: wanted.map((name) => ({
      name,
      status: keysOf(name).some((key) => result.direct.has(key)) ? 'direct' : keysOf(name).some((key) => result.pinned.has(key)) ? 'transitive' : 'absent',
    })),
    tree: result.tree,
    remaining: result.tree - result.removed.length,
    removed: result.removed,
    vulnerabilities: result.vulnerabilities,
    truncated: false,
  };
}

/**
 * What a repo's stored tree would lose without the dependencies of the given
 * keys (`packageKey`), and the known vulnerabilities that would go along.
 * Null when its lockfiles record no tree, or one too large to be kept whole.
 */
function removalOf(lock: Record<string, any> | undefined, vulnerabilities: Record<string, any> | undefined, remove: Set<string>) {
  const graph = (lock?.graph ?? null) as LockGraph | null;
  if (!graph || lock?.truncated === true || !Array.isArray(graph.requires) || !Array.isArray(graph.roots)) return null;
  const items = (lock?.items ?? []) as LockRow[];
  const packages = items.map(([ecosystem, name]) => ({ ecosystem, name }));
  const { tree, removed } = simulateRemoval(packages, graph, remove);
  const gone = new Set(removed.map((index) => items[index].join('\n')));
  return {
    tree,
    removed: removed.map((index) => ({ ecosystem: items[index][0], name: items[index][1], version: items[index][2] })),
    vulnerabilities: ((vulnerabilities?.items ?? []) as Record<string, any>[])
      .filter((finding) => gone.has(`${finding.ecosystem}\n${finding.name}\n${finding.version}`))
      .map((finding) => ({ id: finding.id, ecosystem: finding.ecosystem, name: finding.name, version: finding.version, severity: finding.severity })),
    direct: new Set(graph.roots.map((index) => packageKey(packages[index].ecosystem, packages[index].name))),
    pinned: new Set(packages.map((pkg) => packageKey(pkg.ecosystem, pkg.name))),
  };
}

export interface UnusedDependencies {
  /** Repos whose source files were read for imports: of the others nothing can be said. */
  repos_read: number;
  repos: {
    repo: string;
    /** What the repo declares and imports nowhere, tooling aside, with what each brings into its tree. */
    packages: { ecosystem: string; name: string; version: string; scope: string; manifest: string; tree: { brings: number; exclusive: number } | null }[];
    /**
     * What removing all of them at once would take off the tree: more than the sum of each when two of them
     * share what they bring. Null when the repo's lockfiles do not record the tree, or it is too large to be kept whole.
     */
    together: { tree: number; removed: number; vulnerabilities: number } | null;
  }[];
}

/**
 * Per repo, the dependencies it declares and no source file of it imports,
 * leaving out what is not meant to be imported (tooling, development-only
 * packages) and what only tests import: where a declaration may be a
 * leftover. Biggest saving first. A package used without an import (from a
 * config file, the command line, a plugin name) is not seen, so this is a
 * list to check, not to act on blindly.
 */
export async function listUnusedDependencies(ctx: AppContext, now: Date = new Date(), only?: string[]): Promise<UnusedDependencies> {
  const [{ inventory, locks, usage, active }, findings] = await Promise.all([gatherInventory(ctx, now, only), ctx.storage.signals.listSignals('vulnerabilities')]);
  const byRepo = new Map<string, UnusedDependencies['repos'][number]['packages']>();
  for (const pkg of inventory.packages) {
    for (const use of pkg.usages) {
      if (use.imports?.kind !== 'none') continue;
      const packages = byRepo.get(use.repo) ?? [];
      // Declared in two manifests of the repo: once is enough.
      if (!packages.some((known) => known.ecosystem === pkg.ecosystem && known.name === pkg.name)) {
        packages.push({ ecosystem: pkg.ecosystem, name: pkg.name, version: use.version, scope: use.scope, manifest: use.manifest, tree: use.tree });
      }
      byRepo.set(use.repo, packages);
    }
  }

  const lockOf = new Map(locks.map((record) => [record.full_name, record.data]));
  const findingsOf = new Map(findings.map((record) => [record.full_name, record.data]));
  const repos = [...byRepo.entries()].map(([repo, packages]) => {
    packages.sort((a, b) => (b.tree?.exclusive ?? -1) - (a.tree?.exclusive ?? -1) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const result = removalOf(lockOf.get(repo), findingsOf.get(repo), new Set(packages.map((pkg) => packageKey(pkg.ecosystem, pkg.name))));
    return { repo, packages, together: result && { tree: result.tree, removed: result.removed.length, vulnerabilities: result.vulnerabilities.length } };
  });
  return {
    repos_read: usage.filter((record) => active.has(record.full_name)).length,
    repos: repos.sort((a, b) => (b.together?.removed ?? -1) - (a.together?.removed ?? -1) || b.packages.length - a.packages.length || (a.repo < b.repo ? -1 : 1)),
  };
}

export interface PackageLocation {
  repo: string;
  ecosystem: string;
  name: string;
  /** Every version of it the repo's lockfiles pin. */
  versions: string[];
  /** Whether the repo declares it itself, or only gets it through another package. */
  direct: boolean;
}

/**
 * Where a package is, anywhere in the dependency trees of the active repos:
 * the question to ask when a package turns out to be vulnerable. `query`
 * matches the name exactly, or as a substring when no exact match exists.
 */
export async function locatePackage(ctx: AppContext, query: string, only?: string[]): Promise<{ query: string; exact: boolean; repos: number; locations: PackageLocation[] }> {
  const [locks, declared, repos] = await Promise.all([
    ctx.storage.signals.listSignals('lockfile'),
    ctx.storage.signals.listSignals('dependencies'),
    ctx.storage.repos.listRepos(),
  ]);
  const active = scopeOf(repos, only);
  const wanted = query.trim().toLowerCase();

  const direct = new Set<string>();
  for (const record of declared) {
    for (const item of (record.data.items ?? []) as Record<string, any>[]) {
      direct.add(`${record.full_name}\n${item.ecosystem}\n${canonicalName(item.ecosystem, item.name)}`);
    }
  }

  const collect = (matches: (name: string) => boolean) => {
    const found = new Map<string, PackageLocation>();
    for (const record of locks) {
      if (!active.has(record.full_name)) continue;
      for (const [ecosystem, name, version] of (record.data.items ?? []) as LockRow[]) {
        if (!matches(name.toLowerCase())) continue;
        const key = `${record.full_name}\n${ecosystem}\n${name}`;
        const location = found.get(key) ?? {
          repo: record.full_name, ecosystem, name, versions: [],
          direct: direct.has(`${record.full_name}\n${ecosystem}\n${canonicalName(ecosystem, name)}`),
        };
        location.versions.push(version);
        found.set(key, location);
      }
    }
    return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.repo.localeCompare(b.repo));
  };

  let locations = collect((name) => name === wanted);
  const exact = locations.length > 0;
  if (!exact) locations = collect((name) => name.includes(wanted)).slice(0, 200);
  return { query: query.trim(), exact, repos: new Set(locations.map((location) => location.repo)).size, locations };
}

const SEVERITY_ORDER = ['critical', 'high', 'moderate', 'low', 'unknown'];

export interface VulnerablePackage {
  id: string;
  aliases: string[];
  ecosystem: string;
  name: string;
  version: string;
  severity: string;
  summary: string;
  fixed: string | null;
  url: string;
  /** The repos whose lockfiles pin this version. */
  repos: string[];
}

/**
 * Known vulnerabilities across the active repos, one row per advisory and
 * pinned version with the repos it is in, worst and most widespread first.
 * Built from the `vulnerabilities` signal: no lookups at request time.
 */
export async function listVulnerabilities(ctx: AppContext, only?: string[]) {
  const [records, repos] = await Promise.all([
    ctx.storage.signals.listSignals('vulnerabilities'),
    ctx.storage.repos.listRepos(),
  ]);
  const active = scopeOf(repos, only);
  const checked = records.filter((record) => active.has(record.full_name) && record.data.enabled === true);

  const rows = new Map<string, VulnerablePackage>();
  const bySeverity: Record<string, number> = Object.fromEntries(SEVERITY_ORDER.map((severity) => [severity, 0]));
  const affected = new Set<string>();
  for (const record of checked) {
    for (const item of (record.data.items ?? []) as Record<string, any>[]) {
      const key = `${item.ecosystem}\n${item.name}\n${item.version}\n${item.id}`;
      const row = rows.get(key) ?? { ...(item as Omit<VulnerablePackage, 'repos'>), repos: [] };
      row.repos.push(record.full_name);
      rows.set(key, row);
      affected.add(record.full_name);
    }
  }
  const items = [...rows.values()].sort((a, b) =>
    SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || b.repos.length - a.repos.length || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  for (const row of items) bySeverity[row.severity] = (bySeverity[row.severity] ?? 0) + 1;

  return {
    /** Repos whose pinned versions were looked up, and how many of them have a finding. */
    repos_checked: checked.length,
    repos_affected: affected.size,
    packages_checked: checked.reduce((sum, record) => sum + (Number(record.data.checked) || 0), 0),
    total: items.length,
    bySeverity,
    truncated: checked.filter((record) => record.data.truncated === true).map((record) => record.full_name),
    items,
  };
}
