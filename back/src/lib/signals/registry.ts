import { globToRegExp } from '../../domain/glob';
import type { SignalCollector } from './types';
import { findManifests, parseManifest, type Dependency } from './manifests';

const NPM = 'https://registry.npmjs.org';
const PYPI = 'https://pypi.org/pypi';
const TIMEOUT_MS = 10_000;
/** Packages looked up per repo. */
const MAX_PACKAGES = 400;
const CONCURRENCY = 8;

/** What a public registry says about a package. */
export interface RegistryInfo {
  ecosystem: 'npm' | 'pypi';
  name: string;
  /** The version the registry serves by default. */
  latest: string;
  /** When the registry last saw a release of it. Null when it does not say. */
  published_at: string | null;
  /** The maintainers' notice when the latest version is deprecated, yanked or marked inactive. Null otherwise. */
  deprecated: string | null;
}

type Lookup = Pick<RegistryInfo, 'latest' | 'published_at' | 'deprecated'>;

/** What npm's abbreviated package document says. Null when it names no latest version. Pure. */
export function summarizeNpm(doc: any): Lookup | null {
  const latest = doc?.['dist-tags']?.latest;
  if (typeof latest !== 'string' || !latest) return null;
  const notice = doc?.versions?.[latest]?.deprecated;
  return {
    latest,
    published_at: typeof doc?.modified === 'string' ? doc.modified : null,
    deprecated: typeof notice === 'string' && notice ? notice.slice(0, 300) : null,
  };
}

/** What PyPI's package document says. Null when it names no version. Pure. */
export function summarizePypi(doc: any): Lookup | null {
  const latest = doc?.info?.version;
  if (typeof latest !== 'string' || !latest) return null;
  const uploads: string[] = (Array.isArray(doc?.urls) ? doc.urls : [])
    .map((file: any) => file?.upload_time_iso_8601).filter((time: unknown): time is string => typeof time === 'string').sort();
  const classifiers: unknown[] = Array.isArray(doc?.info?.classifiers) ? doc.info.classifiers : [];
  const deprecated = doc?.info?.yanked === true
    ? String(doc.info.yanked_reason || 'The latest release was yanked').slice(0, 300)
    : classifiers.includes('Development Status :: 7 - Inactive') ? 'Marked inactive by its maintainers' : null;
  return { latest, published_at: uploads.at(-1) ?? null, deprecated };
}

/** Answers already read in this process: the same packages come up in repo after repo. */
const cache = new Map<string, { at: number; info: Lookup | null }>();
const CACHE_MS = 6 * 3_600_000;
const CACHE_LIMIT = 5000;

/** For tests. */
export function clearRegistryCache() { cache.clear(); }

async function fetchJson(url: string, accept: string): Promise<any | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers: { Accept: accept }, signal: controller.signal });
    // Not in the public registry: a private package, or a name that only exists elsewhere.
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`The registry answered HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

/** A package name as the npm registry takes it in a URL: `@scope/name` → `@scope%2Fname`. */
const npmPath = (name: string) => (name.startsWith('@') ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name));

/** The registry's answer for one package; null when it does not know it. Throws when it cannot be asked. */
async function lookUp(ecosystem: 'npm' | 'pypi', name: string): Promise<Lookup | null> {
  const key = `${ecosystem}\n${name}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.info;
  const info = ecosystem === 'npm'
    // The abbreviated document: versions and tags without each version's full manifest.
    ? summarizeNpm(await fetchJson(`${NPM}/${npmPath(name)}`, 'application/vnd.npm.install-v1+json'))
    : summarizePypi(await fetchJson(`${PYPI}/${encodeURIComponent(name)}/json`, 'application/json'));
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, { at: Date.now(), info });
  return info;
}

/** Declared from somewhere that is not a registry: a workspace, a path, a git repo, a URL. */
const NOT_FROM_REGISTRY = /^(workspace:|file:|link:|portal:|catalog:|git\+|git:|github:|https?:|npm:)|\s@\s|\//;

const pypiName = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-');

/** The packages worth asking a public registry about, once each. Pure. */
export function lookupCandidates(dependencies: Dependency[], privatePatterns: string[]): { wanted: Dependency[]; skipped: number } {
  const isPrivate = privatePatterns.map(globToRegExp);
  const wanted = new Map<string, Dependency>();
  let skipped = 0;
  for (const dependency of dependencies) {
    if (dependency.ecosystem !== 'npm' && dependency.ecosystem !== 'pypi') continue;
    const name = dependency.ecosystem === 'pypi' ? pypiName(dependency.name) : dependency.name;
    const key = `${dependency.ecosystem}\n${name}`;
    if (wanted.has(key)) continue;
    if (isPrivate.some((pattern) => pattern.test(dependency.name))) { skipped++; continue; }
    if (NOT_FROM_REGISTRY.test(dependency.version)) continue;
    wanted.set(key, { ...dependency, name });
  }
  return { wanted: [...wanted.values()], skipped };
}

/**
 * The latest version of each npm and PyPI package the repo declares, from the
 * public registries. Only asked when the policy turns it on: package names are
 * sent to registry.npmjs.org and pypi.org (never the repo's name, nor the names
 * the policy lists as private).
 */
export const collectRegistry: SignalCollector = async (ctx) => {
  if (!ctx.policy.registry) return { enabled: false };

  const declared: Dependency[] = [];
  for (const path of findManifests(await ctx.tree())) {
    const text = await ctx.readFile(path);
    if (text !== null) declared.push(...parseManifest(path, text).dependencies);
  }
  const { wanted, skipped } = lookupCandidates(declared, ctx.policy.privatePackages ?? []);
  const asked = wanted.slice(0, MAX_PACKAGES);

  const items: RegistryInfo[] = [];
  let unknown = 0;
  let failed = 0;
  for (let start = 0; start < asked.length; start += CONCURRENCY) {
    const batch = asked.slice(start, start + CONCURRENCY);
    const answers = await Promise.allSettled(batch.map((dep) => lookUp(dep.ecosystem as 'npm' | 'pypi', dep.name)));
    answers.forEach((answer, index) => {
      if (answer.status === 'rejected') failed++;
      else if (answer.value === null) unknown++;
      else items.push({ ecosystem: batch[index].ecosystem as 'npm' | 'pypi', name: batch[index].name, ...answer.value });
    });
  }
  // Nothing answered: better an error than a signal that says every package is unknown.
  if (asked.length > 0 && failed === asked.length) throw new Error('The package registries could not be reached');

  return {
    enabled: true,
    /** Packages asked about, and what came of it. */
    checked: asked.length,
    found: items.length,
    /** Not in the public registry. */
    unknown,
    failed,
    /** Left out because the policy lists them as private. */
    skipped_private: skipped,
    deprecated: items.filter((item) => item.deprecated !== null).length,
    truncated: wanted.length > asked.length,
    items,
  };
};
