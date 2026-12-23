/**
 * Line counting, in the background and incremental.
 *
 * Git names every file content by its blob id, and a content always has the
 * same lines, so counts are cached by blob id (with the comment syntax they
 * were read with) and a file is counted once ever. Counting a repo means:
 * read its tree (one request), look up the blob ids in the cache, read only
 * the contents not seen before, and add everything up.
 *
 * Which repos need counting comes from the database: those never counted,
 * or whose tree (as the last health sync saw it) is not the one counted. So
 * the work survives restarts, and a pass that runs out of budget leaves its
 * progress in the cache for the next one.
 *
 * The same pass reads what each JavaScript, TypeScript, Python and PHP file
 * imports, cached by blob id too, and stores the repo's total as its `usage`
 * signal: how many files import each module.
 */
import type { AppContext } from '../application/context';
import type { BlobImports, BlobLineCount, LocPendingRepo } from '../application/ports/storage';
import { classifyFile, parseGitAttributes, NO_ATTRIBUTES, type ClassifiedFile } from '../lib/loc/classify';
import { countLines, isBinary } from '../lib/loc/count';
import {
  EmptyRepoError, fetchBlob, fetchTree, streamTarball, type TreeFile,
} from '../lib/loc/github-source';
import { breakdownOf, LOC_METHOD, tallyFiles, type CountedFile, type LocTally } from '../lib/loc/tally';
import { extractImports, IMPORT_READERS, importReaderOf, isTestPath, type ImportReader } from '../lib/usage/imports';
import { MAX_USAGE_ROWS, type UsageRow } from '../lib/usage/resolve';

export interface LocSyncOptions {
  /** Blobs read one by one per repo and pass; the rest wait for the next pass. */
  maxBlobFetches?: number;
  /** With more new blobs than this, the repo's tarball is read instead (one download for all). */
  tarballThreshold?: number;
  /** Largest repo (GitHub's size, KB) whose tarball may be read; bigger ones go blob by blob. */
  tarballMaxKb?: number;
  /** Repos counted per pass. */
  maxRepos?: number;
  log?: (message: string) => void;
}

export type RepoCountOutcome = 'counted' | 'partial' | 'empty';

export interface LocSyncSummary {
  counted: string[];
  partial: string[];
  failed: { repo: string; error: string }[];
}

const DEFAULTS: Required<Omit<LocSyncOptions, 'log'>> = {
  maxBlobFetches: 500,
  tarballThreshold: 200,
  tarballMaxKb: Infinity,
  maxRepos: Infinity,
};

/** Rows written to the cache at a time while a tarball streams. */
const FLUSH_EVERY = 500;

/** Marks a repo counted while it had no commits; a later sync with a tree makes it pending again. */
const EMPTY_TREE = 'empty';

const key = (sha: string, syntax: string) => `${sha}:${syntax}`;

/** A repo whose count failed is left alone this long, so one broken repo does not cost a request every pass. */
const RETRY_AFTER_MS = 60 * 60_000;
const retryAt = new Map<string, number>();

interface RepoFile extends ClassifiedFile {
  sha: string;
  /** How its imports are read; null for files whose imports are not. */
  reader: ImportReader | null;
}

/** The signal a repo's imports are stored as. */
export const USAGE_SIGNAL = 'usage';

/** Forgets past failures (tests). */
export function resetLocRetries(): void {
  retryAt.clear();
}

/** Counts every pending repo, one at a time. */
export async function runLocSync(ctx: AppContext, options: LocSyncOptions = {}): Promise<LocSyncSummary> {
  const opts = { ...DEFAULTS, ...options };
  const log = options.log ?? (() => {});
  const summary: LocSyncSummary = { counted: [], partial: [], failed: [] };

  const now = Date.now();
  const pending = (await ctx.storage.loc.listPending())
    .filter((repo) => (retryAt.get(repo.full_name) ?? 0) <= now)
    .slice(0, opts.maxRepos);
  for (const repo of pending) {
    try {
      const outcome = await countRepo(ctx, repo, opts, log);
      retryAt.delete(repo.full_name);
      if (outcome === 'partial') summary.partial.push(repo.full_name);
      else summary.counted.push(repo.full_name);
    } catch (error: any) {
      retryAt.set(repo.full_name, Date.now() + RETRY_AFTER_MS);
      summary.failed.push({ repo: repo.full_name, error: error.message });
      log(`Line count failed for ${repo.full_name}: ${error.message}`);
    }
  }
  return summary;
}

/** Counts one repo at its default branch. 'partial' when the budget ran out before every file was read. */
export async function countRepo(
  ctx: AppContext,
  repo: LocPendingRepo,
  options: LocSyncOptions = {},
  log: (message: string) => void = () => {},
): Promise<RepoCountOutcome> {
  const opts = { ...DEFAULTS, ...options };
  const token = ctx.config.GITHUB_TOKEN;
  const fullName = repo.full_name;

  let tree;
  try {
    tree = await fetchTree(token, fullName, repo.default_branch);
  } catch (error) {
    if (!(error instanceof EmptyRepoError)) throw error;
    await ctx.storage.loc.saveRepoLines(fullName, EMPTY_TREE, {
      loc: 0, totalLines: 0, fileCount: 0, breakdown: breakdownOf(tallyFiles([]).repo),
    });
    await ctx.storage.signals.upsertSignal(fullName, USAGE_SIGNAL, usageOf([], new Map(), EMPTY_TREE));
    return 'empty';
  }
  if (tree.truncated) log(`Tree of ${fullName} is truncated by GitHub; counting the files it lists.`);

  const files = await classifyTree(token, fullName, tree.files);
  const counts = await cachedCounts(ctx, files);
  const imports = await cachedImports(ctx, files);

  const missing = () => files.filter((f) => !counts.has(key(f.sha, f.syntax)) || lacksImports(f, imports));

  // Many new files: one tarball download fills the cache for all of them.
  const sizeKb = repo.repo_size_kb ?? 0;
  if (missing().length > opts.tarballThreshold && sizeKb <= opts.tarballMaxKb) {
    try {
      await countFromTarball(ctx, fullName, repo.default_branch, files, counts, imports);
    } catch (error: any) {
      log(`Tarball of ${fullName} could not be read (${error.message}); reading files one by one.`);
    }
  }

  // What the tarball did not cover (it moved on, or files changed by export rules) is read blob by blob.
  const left = uniqueByContent(missing());
  const batch = left.slice(0, opts.maxBlobFetches);
  const rows: BlobLineCount[] = [];
  const importRows: BlobImports[] = [];
  for (const file of batch) {
    const bytes = await fetchBlob(token, fullName, file.sha);
    if (!counts.has(key(file.sha, file.syntax))) {
      const row = { sha: file.sha, syntax: file.syntax, ...countLines(bytes, file.syntax) };
      counts.set(key(file.sha, file.syntax), row);
      rows.push(row);
    }
    if (lacksImports(file, imports)) importRows.push(readImports(file.sha, file.reader!, bytes, imports));
    if (rows.length >= FLUSH_EVERY) await ctx.storage.loc.putBlobCounts(rows.splice(0));
    if (importRows.length >= FLUSH_EVERY) await ctx.storage.loc.putBlobImports(importRows.splice(0));
  }
  await ctx.storage.loc.putBlobCounts(rows);
  await ctx.storage.loc.putBlobImports(importRows);

  if (left.length > batch.length) {
    log(`Counted ${batch.length} of ${left.length} new files of ${fullName}; the rest in the next pass.`);
    return 'partial';
  }

  const counted: CountedFile[] = files.map((f) => ({ ...f, counts: counts.get(key(f.sha, f.syntax))! }));
  const apps = await ctx.storage.apps.listAppsByRepo(fullName);
  const { repo: totals, apps: appTotals } = tallyFiles(counted, apps.map((a) => a.app_path));

  await ctx.storage.loc.saveRepoLines(fullName, tree.sha, toLineTotals(totals));
  for (const app of apps) {
    await ctx.storage.loc.saveAppLines(app.slug, toLineTotals(appTotals.get(app.app_path)!));
  }
  // Today's snapshot, if the sync already took it, shows the fresh counts.
  await ctx.storage.metrics.updateSnapshotLines(fullName, {
    loc: totals.loc, totalLines: totals.totalLines, fileCount: totals.fileCount, method: LOC_METHOD,
  });
  await ctx.storage.signals.upsertSignal(fullName, USAGE_SIGNAL, usageOf(files, imports, tree.sha));
  return 'counted';
}

const decoder = new TextDecoder('utf-8');

const lacksImports = (file: RepoFile, imports: Map<string, BlobImports>) =>
  file.reader !== null && !imports.has(key(file.sha, file.reader));

/** Reads a file's imports and remembers them. Binary content imports nothing. */
function readImports(sha: string, reader: ImportReader, bytes: Uint8Array, imports: Map<string, BlobImports>): BlobImports {
  const row: BlobImports = { sha, reader, modules: isBinary(bytes) ? [] : extractImports(decoder.decode(bytes), reader) };
  imports.set(key(sha, reader), row);
  return row;
}

/**
 * A Python file's modules with the packages above them: importing `a.b` and
 * `a.c` is importing `a` once, in two statements. So a package is counted
 * once per file whichever of its modules the file imports. The same goes for
 * a PHP namespace.
 */
function withParents(modules: [string, number][], separator: string): [string, number][] {
  const sites = new Map<string, number>();
  for (const [module, count] of modules) {
    const parts = module.split(separator);
    for (let depth = 1; depth <= parts.length; depth++) {
      const name = parts.slice(0, depth).join(separator);
      sites.set(name, (sites.get(name) ?? 0) + count);
    }
  }
  return [...sites.entries()];
}

const ECOSYSTEM_OF: Record<ImportReader, string> = { js: 'npm', py: 'pypi', php: 'composer' };
/** What separates the levels of a module's name; an npm package has none. */
const SEPARATOR: Partial<Record<ImportReader, string>> = { py: '.', php: '\\' };

/** A repo's imports added up per module: the `usage` signal. Pure. */
export function usageOf(files: RepoFile[], imports: Map<string, BlobImports>, treeSha: string) {
  const byModule = new Map<string, UsageRow>();
  let read = 0;
  for (const file of files) {
    if (file.reader === null) continue;
    const found = imports.get(key(file.sha, file.reader));
    if (!found) continue;
    read++;
    const ecosystem = ECOSYSTEM_OF[file.reader];
    const separator = SEPARATOR[file.reader];
    const test = isTestPath(file.path);
    for (const [module, sites] of separator ? withParents(found.modules, separator) : found.modules) {
      const id = `${ecosystem}\n${module}`;
      const row = byModule.get(id) ?? [ecosystem, module, 0, 0, 0];
      if (test) row[4]++;
      else { row[2]++; row[3] += sites; }
      byModule.set(id, row);
    }
  }
  const items = [...byModule.values()]
    .sort((a, b) => b[2] + b[4] - (a[2] + a[4]) || (a[1] < b[1] ? -1 : 1))
    .slice(0, MAX_USAGE_ROWS);
  return { tree_sha: treeSha, files_read: read, readers: IMPORT_READERS, total: items.length, truncated: byModule.size > MAX_USAGE_ROWS, items };
}

function toLineTotals(tally: LocTally) {
  return { loc: tally.loc, totalLines: tally.totalLines, fileCount: tally.fileCount, breakdown: breakdownOf(tally) };
}

/** The tree's files that are counted, with the repo's `.gitattributes` applied. */
async function classifyTree(token: string, fullName: string, treeFiles: TreeFile[]): Promise<RepoFile[]> {
  const attributesFile = treeFiles.find((f) => f.path === '.gitattributes');
  const attributes = attributesFile
    ? parseGitAttributes(new TextDecoder().decode(await fetchBlob(token, fullName, attributesFile.sha)))
    : NO_ATTRIBUTES;

  const files: RepoFile[] = [];
  for (const file of treeFiles) {
    const classified = classifyFile(file.path, attributes);
    if (classified) files.push({ ...classified, sha: file.sha, reader: classified.class === 'code' ? importReaderOf(classified.language) : null });
  }
  return files;
}

async function cachedCounts(ctx: AppContext, files: RepoFile[]): Promise<Map<string, BlobLineCount>> {
  const rows = await ctx.storage.loc.getBlobCounts(files.map((f) => f.sha));
  return new Map(rows.map((r) => [key(r.sha, r.syntax), r]));
}

async function cachedImports(ctx: AppContext, files: RepoFile[]): Promise<Map<string, BlobImports>> {
  const rows = await ctx.storage.loc.getBlobImports(files.filter((f) => f.reader !== null).map((f) => f.sha));
  return new Map(rows.map((r) => [key(r.sha, r.reader), r]));
}

/** One file per content, syntax and reader: copies of a file are read once. */
function uniqueByContent(files: RepoFile[]): RepoFile[] {
  const seen = new Set<string>();
  return files.filter((f) => {
    const k = `${key(f.sha, f.syntax)}:${f.reader}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Reads the tarball and caches the counts of every listed file it holds. */
async function countFromTarball(
  ctx: AppContext,
  fullName: string,
  ref: string,
  files: RepoFile[],
  counts: Map<string, BlobLineCount>,
  imports: Map<string, BlobImports>,
): Promise<void> {
  const syntaxesByPath = new Map<string, string[]>();
  const readerByPath = new Map<string, ImportReader>();
  for (const file of files) {
    syntaxesByPath.set(file.path, [file.syntax]);
    if (file.reader) readerByPath.set(file.path, file.reader);
  }

  const rows: BlobLineCount[] = [];
  const importRows: BlobImports[] = [];
  await streamTarball(ctx.config.GITHUB_TOKEN, fullName, ref, (path) => syntaxesByPath.has(path), async ({ path, sha, bytes }) => {
    for (const syntax of syntaxesByPath.get(path)!) {
      if (counts.has(key(sha, syntax))) continue;
      const row = { sha, syntax, ...countLines(bytes, syntax as RepoFile['syntax']) };
      counts.set(key(sha, syntax), row);
      rows.push(row);
    }
    const reader = readerByPath.get(path);
    if (reader && !imports.has(key(sha, reader))) importRows.push(readImports(sha, reader, bytes, imports));
    if (rows.length >= FLUSH_EVERY) await ctx.storage.loc.putBlobCounts(rows.splice(0));
    if (importRows.length >= FLUSH_EVERY) await ctx.storage.loc.putBlobImports(importRows.splice(0));
  });
  await ctx.storage.loc.putBlobCounts(rows);
  await ctx.storage.loc.putBlobImports(importRows);
}
