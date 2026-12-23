import { globToRegExp } from '../../domain/glob';
import type { SignalCollector } from './types';
import { canonicalName, findManifests, parseManifest, type Dependency } from './manifests';

const NPM = 'https://registry.npmjs.org';
const PYPI = 'https://pypi.org/pypi';
const PACKAGIST = 'https://repo.packagist.org/p2';
const TIMEOUT_MS = 10_000;
/** Packages looked up per repo. */
const MAX_PACKAGES = 400;
const CONCURRENCY = 8;

type Ecosystem = 'npm' | 'pypi' | 'composer';

/** What a public registry says about a package. */
export interface RegistryInfo {
  ecosystem: Ecosystem;
  name: string;
  /** The version the registry serves by default. */
  latest: string;
  /** When the registry last saw a release of it. Null when it does not say. */
  published_at: string | null;
  /** The maintainers' notice when the latest version is deprecated, yanked, abandoned or marked inactive. Null otherwise. */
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

/**
 * What Packagist's package document says. Null when it lists no version. Pure.
 * It lists the tagged versions, newest first, and writes in each one only what
 * changed from the one before: a notice for the whole package is on the first.
 */
export function summarizePackagist(doc: any): Lookup | null {
  const [listed] = Object.values<any>(doc?.packages ?? {});
  const versions: any[] = (Array.isArray(listed) ? listed : []).filter((entry) => typeof entry?.version === 'string' && entry.version);
  // Composer installs stable versions unless told otherwise.
  const newest = versions.find((entry) => !/-(dev|alpha|beta|rc)/i.test(entry.version_normalized ?? entry.version)) ?? versions[0];
  if (!newest) return null;
  const { abandoned } = versions[0];
  return {
    latest: newest.version.replace(/^v(?=\d)/, ''),
    published_at: typeof newest.time === 'string' ? newest.time : null,
    deprecated: !abandoned ? null
      : typeof abandoned === 'string' ? `Abandoned by its maintainers, who suggest ${abandoned}`.slice(0, 300) : 'Abandoned by its maintainers',
  };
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

const ASK: Record<Ecosystem, (name: string) => Promise<Lookup | null>> = {
  // The abbreviated document: versions and tags without each version's full manifest.
  npm: async (name) => summarizeNpm(await fetchJson(`${NPM}/${npmPath(name)}`, 'application/vnd.npm.install-v1+json')),
  pypi: async (name) => summarizePypi(await fetchJson(`${PYPI}/${encodeURIComponent(name)}/json`, 'application/json')),
  composer: async (name) => summarizePackagist(await fetchJson(`${PACKAGIST}/${name.split('/').map(encodeURIComponent).join('/')}.json`, 'application/json')),
};

type Askable = Dependency & { ecosystem: Ecosystem };
const isAskable = (dependency: Dependency): dependency is Askable => dependency.ecosystem in ASK;

/** The registry's answer for one package; null when it does not know it. Throws when it cannot be asked. */
async function lookUp(ecosystem: Ecosystem, name: string): Promise<Lookup | null> {
  const key = `${ecosystem}\n${name}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.info;
  const info = await ASK[ecosystem](name);
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, { at: Date.now(), info });
  return info;
}

/** Declared from somewhere that is not a registry: a workspace, a path, a git repo, a URL. */
const NOT_FROM_REGISTRY = /^(workspace:|file:|link:|portal:|catalog:|git\+|git:|github:|https?:|npm:)|\s@\s|\//;

/**
 * Which packages of a composer.json may not come from Packagist. Its version
 * does not tell: a private package is declared like any other, next to a
 * `repositories` entry it is found in. Once there is one, only what
 * composer.lock says came from Packagist is taken as public. Pure.
 */
export function notFromPackagist(manifest: string, lockfile: string | null): (name: string) => boolean {
  const parse = (text: string | null) => { try { return JSON.parse(text ?? ''); } catch { return null; } };
  if (Object.keys(parse(manifest)?.repositories ?? {}).length === 0) return () => false;
  const lock = parse(lockfile);
  const isPublic = new Set([lock?.packages, lock?.['packages-dev']]
    .flatMap((list): any[] => (Array.isArray(list) ? list : []))
    .filter((entry) => typeof entry?.name === 'string' && /^https:\/\/packagist\.org\//.test(entry['notification-url'] ?? ''))
    .map((entry) => canonicalName('composer', entry.name)));
  return (name) => !isPublic.has(canonicalName('composer', name));
}

/** The packages worth asking a public registry about, once each. Pure. */
export function lookupCandidates(dependencies: Dependency[], privatePatterns: string[]): { wanted: Askable[]; skipped: number } {
  const isPrivate = privatePatterns.map(globToRegExp);
  const wanted = new Map<string, Askable>();
  let skipped = 0;
  for (const dependency of dependencies) {
    if (!isAskable(dependency)) continue;
    const name = canonicalName(dependency.ecosystem, dependency.name);
    const key = `${dependency.ecosystem}\n${name}`;
    if (wanted.has(key)) continue;
    if (isPrivate.some((pattern) => pattern.test(dependency.name))) { skipped++; continue; }
    // A Composer version never says where the package comes from, and a branch may have a slash: `dev-feature/x`.
    if (dependency.ecosystem !== 'composer' && NOT_FROM_REGISTRY.test(dependency.version)) continue;
    wanted.set(key, { ...dependency, name });
  }
  return { wanted: [...wanted.values()], skipped };
}

/**
 * The latest version of each npm, PyPI and Composer package the repo declares, from the
 * public registries. Only asked when the policy turns it on: package names are
 * sent to registry.npmjs.org, pypi.org and repo.packagist.org (never the repo's
 * name, nor the names the policy lists as private).
 */
export const collectRegistry: SignalCollector = async (ctx) => {
  if (!ctx.policy.registry) return { enabled: false };

  const declared: Dependency[] = [];
  for (const path of findManifests(await ctx.tree())) {
    const text = await ctx.readFile(path);
    if (text === null) continue;
    const { dependencies } = parseManifest(path, text);
    if (!/(^|\/)composer\.json$/.test(path)) { declared.push(...dependencies); continue; }
    const isElsewhere = notFromPackagist(text, await ctx.readFile(path.replace(/json$/, 'lock')));
    declared.push(...dependencies.filter((dependency) => !isElsewhere(dependency.name)));
  }
  const { wanted, skipped } = lookupCandidates(declared, ctx.policy.privatePackages ?? []);
  const asked = wanted.slice(0, MAX_PACKAGES);

  const items: RegistryInfo[] = [];
  let unknown = 0;
  let failed = 0;
  for (let start = 0; start < asked.length; start += CONCURRENCY) {
    const batch = asked.slice(start, start + CONCURRENCY);
    const answers = await Promise.allSettled(batch.map((dep) => lookUp(dep.ecosystem, dep.name)));
    answers.forEach((answer, index) => {
      if (answer.status === 'rejected') failed++;
      else if (answer.value === null) unknown++;
      else items.push({ ecosystem: batch[index].ecosystem, name: batch[index].name, ...answer.value });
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
