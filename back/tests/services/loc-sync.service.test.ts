import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { packTar } from 'modern-tar';
import { memoryEnv, repoRecord } from '../helpers';
import { gitBlobSha } from '@back/lib/loc/github-source';
import { LOC_METHOD } from '@back/lib/loc/tally';
import { countRepo, resetLocRetries, runLocSync } from '@back/services/loc-sync.service';
import type { Storage } from '@back/application/ports/storage';

const encoder = new TextEncoder();

/** A fake GitHub holding one repo's files, counting the requests it serves. */
function fakeGitHub(initial: Record<string, string>) {
  let files = { ...initial };
  let version = 1;
  const requests = { tree: 0, blob: 0, tarball: 0 };
  let empty = false;
  let failing = false;

  const blobs = async () => {
    const entries = await Promise.all(Object.entries(files).map(async ([path, content]) => {
      const bytes = encoder.encode(content);
      return { path, bytes, sha: await gitBlobSha(bytes) };
    }));
    return entries;
  };

  const handler = async (input: string | URL | Request) => {
    const url = String(input);
    if (failing) return new Response('boom', { status: 500 });
    if (url.includes('/git/trees/')) {
      requests.tree++;
      if (empty) return new Response('{"message":"Git Repository is empty."}', { status: 409 });
      const tree = (await blobs()).map((b) => ({ path: b.path, type: 'blob', sha: b.sha, size: b.bytes.length }));
      return Response.json({ sha: `tree-v${version}`, truncated: false, tree: [...tree, { path: 'src', type: 'tree', sha: 'x' }] });
    }
    if (url.includes('/git/blobs/')) {
      requests.blob++;
      const sha = url.split('/git/blobs/')[1];
      const found = (await blobs()).find((b) => b.sha === sha);
      return found ? new Response(found.bytes) : new Response('not found', { status: 404 });
    }
    if (url.includes('/tarball/')) {
      requests.tarball++;
      const tar = await packTar((await blobs()).map((b) => ({
        header: { name: `acme-a-abc123/${b.path}`, size: b.bytes.length, type: 'file' as const },
        body: b.bytes,
      })));
      const gzipped = new Blob([tar]).stream().pipeThrough(new CompressionStream('gzip'));
      return new Response(gzipped);
    }
    return new Response('unexpected', { status: 500 });
  };

  return {
    handler,
    requests,
    reset: () => { requests.tree = 0; requests.blob = 0; requests.tarball = 0; },
    change(next: Record<string, string>) { files = { ...files, ...next }; version++; },
    setEmpty(value: boolean) { empty = value; },
    setFailing(value: boolean) { failing = value; },
  };
}

const FILES = {
  'src/index.ts': '// entry\nimport { a } from "./a";\n\nconsole.log(a);\n',
  'src/a.ts': 'export const a = 1;\n',
  'apps/web/main.py': '# web\nprint("hi")\n',
  'data/clients.json': '{\n  "a": 1\n}\n',
  'package-lock.json': '{\n}\n',
  'README.md': '# Title\n\nText\n',
  'logo.png': '\u0000binary',
  'node_modules/x/index.js': 'ignored();\n',
};

describe('loc-sync.service', () => {
  let storage: Storage;
  let ctx: any;
  let github: ReturnType<typeof fakeGitHub>;

  beforeEach(async () => {
    resetLocRetries();
    const memory = memoryEnv();
    storage = memory.storage;
    ctx = { config: memory.env, storage };
    await storage.repos.refreshFromGitHub([repoRecord('acme/a')] as any);
    github = fakeGitHub(FILES);
    vi.stubGlobal('fetch', vi.fn(github.handler));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const repo = async () => (await storage.repos.getRepo('acme/a'))!;

  it('counts a repo exactly, by kind of file, reading each file once', async () => {
    const summary = await runLocSync(ctx);

    expect(summary).toEqual({ counted: ['acme/a'], partial: [], failed: [] });
    // One tree, one read per counted file (the image and node_modules are not counted).
    expect(github.requests).toEqual({ tree: 1, blob: 6, tarball: 0 });
    expect(await repo()).toMatchObject({
      // index.ts: 2 code lines; a.ts: 1; main.py: 1.
      loc: 4,
      file_count: 3,
      // Every line of the six counted files.
      total_lines: 4 + 1 + 2 + 3 + 2 + 3,
      loc_tree_sha: 'tree-v1',
      loc_breakdown: {
        method: LOC_METHOD,
        classes: { code: 7, data: 3, generated: 2, docs: 3 },
        languages: expect.objectContaining({
          TypeScript: { files: 2, code: 3, comments: 1, blanks: 1, other: 0 },
          JSON: { files: 2, code: 0, comments: 0, blanks: 0, other: 5 },
        }),
      },
    });
  });

  it('does nothing for a repo counted at its current tree', async () => {
    await runLocSync(ctx);
    github.reset();

    expect(await runLocSync(ctx)).toEqual({ counted: [], partial: [], failed: [] });
    expect(github.requests).toEqual({ tree: 0, blob: 0, tarball: 0 });
  });

  it('recounts when a sync sees a new tree, reading only the changed files', async () => {
    await runLocSync(ctx);
    github.change({ 'src/a.ts': 'export const a = 1;\nexport const b = 2;\n' });
    await storage.health.updateRepoHealth('acme/a', {} as any, null, 'good', { default_branch: 'main' }, 'tree-v2');
    github.reset();

    await runLocSync(ctx);

    expect(github.requests).toEqual({ tree: 1, blob: 1, tarball: 0 });
    expect(await repo()).toMatchObject({ loc: 5, loc_tree_sha: 'tree-v2' });
  });

  it('reads the tarball once when many files are new', async () => {
    await runLocSync(ctx, { tarballThreshold: 2 });

    expect(github.requests).toEqual({ tree: 1, blob: 0, tarball: 1 });
    expect(await repo()).toMatchObject({ loc: 4, file_count: 3, total_lines: 15 });
  });

  it('keeps the previous counts while a repo is only partly read, and finishes in later passes', async () => {
    const tight = { maxBlobFetches: 4, tarballMaxKb: -1 };

    expect(await runLocSync(ctx, tight)).toEqual({ counted: [], partial: ['acme/a'], failed: [] });
    expect(await repo()).toMatchObject({ loc: null, loc_tree_sha: null });

    github.reset();
    expect(await runLocSync(ctx, tight)).toEqual({ counted: ['acme/a'], partial: [], failed: [] });
    // Only the two files the first pass did not reach.
    expect(github.requests.blob).toBe(2);
    expect(await repo()).toMatchObject({ loc: 4, loc_tree_sha: 'tree-v1' });
  });

  it('applies .gitattributes', async () => {
    github.change({ '.gitattributes': 'src/a.ts linguist-generated\n' });

    await runLocSync(ctx);

    expect(await repo()).toMatchObject({ loc: 3, file_count: 2 });
  });

  it('totals each app of a monorepo and refreshes today\'s snapshot', async () => {
    await storage.apps.upsertApp({
      repo_full_name: 'acme/a', app_path: 'apps/web', app_name: 'web', slug: 'acme-a-web',
      stack: 'python', detection_source: 'manual',
    });
    const { id } = (await storage.groups.getRepoId('acme/a'))!;
    await storage.metrics.upsertSnapshot({
      repoId: id, fullName: 'acme/a',
      code: { sizeKb: 1, fileCount: 999, loc: 99999, totalLines: null, method: null },
      github: { stars: 0, forks: 0, watchers: 0, subscribersCount: 0, openIssues: 0 },
      health: { hasCi: false, hasTests: false, hasReadme: true, readmeLines: 3, hasGitignore: false, hasRoadmap: false, docsFileCount: 0, docsQuality: 'good' },
      meta: { language: 'TypeScript', isPrivate: false, isArchived: false, isFork: false, isTemplate: false, defaultBranch: 'main' },
    });

    await runLocSync(ctx);

    expect(await storage.apps.getApp('acme-a-web')).toMatchObject({ loc: 1, file_count: 1, total_lines: 2 });
    const [snapshot] = await storage.metrics.getRepoMetrics('acme/a', 1);
    expect(snapshot).toMatchObject({ loc: 4, file_count: 3, total_lines: 15, loc_method: LOC_METHOD });
  });

  it('marks an empty repo counted, with nothing in it', async () => {
    github.setEmpty(true);

    expect(await countRepo(ctx, { full_name: 'acme/a', default_branch: 'main', repo_size_kb: 0, loc_tree_sha: null })).toBe('empty');
    expect(await repo()).toMatchObject({ loc: 0, total_lines: 0, file_count: 0, loc_tree_sha: 'empty' });
    expect(await storage.loc.listPending()).toEqual([]);
  });

  it('leaves a failing repo alone for a while instead of retrying every pass', async () => {
    github.setFailing(true);
    const log = vi.fn();

    const first = await runLocSync(ctx, { log });
    expect(first.failed).toEqual([{ repo: 'acme/a', error: expect.stringContaining('500') }]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Line count failed for acme/a'));

    github.setFailing(false);
    github.reset();
    expect(await runLocSync(ctx)).toEqual({ counted: [], partial: [], failed: [] });
    expect(github.requests.tree).toBe(0);
  });

  describe('imports', () => {
    const SOURCES = {
      'src/app.ts': "import { Hono } from 'hono';\nimport { z } from 'zod';\nimport { a } from './a';\n",
      'src/a.ts': "import { z } from 'zod';\nexport const a = z.string();\n",
      'src/a.test.ts': "import { expect } from 'vitest';\nimport { z } from 'zod';\n",
      'api/main.py': 'import yaml\nfrom fastapi import FastAPI\nfrom fastapi.responses import JSONResponse\n',
      'app/Mail.php': "<?php\nnamespace App;\nuse Acme\\Mail\\Sender;\nuse Acme\\Mail\\Message;\n",
      'docs/example.md': "import nothing from 'markdown';\n",
      'node_modules/x/index.js': "require('ignored');\n",
    };
    const usage = async () => (await storage.signals.getRepoSignals('acme/a')).find((signal) => signal.kind === 'usage')?.data;

    beforeEach(() => {
      github = fakeGitHub(SOURCES);
      vi.stubGlobal('fetch', vi.fn(github.handler));
    });

    it('stores what the repo imports, per module, tests apart', async () => {
      await runLocSync(ctx);

      expect(await usage()).toEqual({
        tree_sha: 'tree-v1',
        files_read: 5,
        readers: ['js', 'py', 'php'],
        total: 10,
        truncated: false,
        items: [
          ['npm', 'zod', 2, 2, 1],
          // One file, two statements: `fastapi` and `fastapi.responses`.
          ['composer', 'acme', 1, 2, 0],
          ['composer', 'acme\\mail', 1, 2, 0],
          ['composer', 'acme\\mail\\message', 1, 1, 0],
          ['composer', 'acme\\mail\\sender', 1, 1, 0],
          ['pypi', 'fastapi', 1, 2, 0],
          ['pypi', 'fastapi.responses', 1, 1, 0],
          ['npm', 'hono', 1, 1, 0],
          ['npm', 'vitest', 0, 0, 1],
          ['pypi', 'yaml', 1, 1, 0],
        ],
      });
      // One read per file serves both the line count and the imports.
      expect(github.requests).toEqual({ tree: 1, blob: 6, tarball: 0 });
    });

    it('reads the imports from the tarball too', async () => {
      await runLocSync(ctx, { tarballThreshold: 2 });

      expect(github.requests).toEqual({ tree: 1, blob: 0, tarball: 1 });
      expect((await usage())!.items).toContainEqual(['npm', 'zod', 2, 2, 1]);
    });

    it('goes back to a repo counted before imports were read, reading only its source files', async () => {
      await runLocSync(ctx);
      // As a version without imports left it: lines counted, nothing known about imports.
      const memory = memoryEnv();
      await memory.storage.repos.refreshFromGitHub([repoRecord('acme/a')] as any);
      await memory.storage.loc.putBlobCounts(await storage.loc.getBlobCounts(await allShas()));
      await memory.storage.loc.saveRepoLines('acme/a', 'tree-v1', { loc: 1, totalLines: 1, fileCount: 1, breakdown: {} });
      github.reset();

      expect(await runLocSync({ config: memory.env, storage: memory.storage } as any)).toEqual({ counted: ['acme/a'], partial: [], failed: [] });

      // The five source files; the Markdown file was already counted and has no imports to read.
      expect(github.requests).toEqual({ tree: 1, blob: 5, tarball: 0 });
      const stored = (await memory.storage.signals.getRepoSignals('acme/a')).find((signal) => signal.kind === 'usage');
      expect(stored!.data.total).toBe(10);
      github.reset();
      expect(await runLocSync({ config: memory.env, storage: memory.storage } as any)).toEqual({ counted: [], partial: [], failed: [] });
      expect(github.requests.tree).toBe(0);
    });

    it('reads a changed file again and leaves the rest', async () => {
      await runLocSync(ctx);
      github.change({ 'src/a.ts': "import { z } from 'zod';\nimport pg from 'pg';\n" });
      await storage.health.updateRepoHealth('acme/a', {} as any, null, 'good', { default_branch: 'main' }, 'tree-v2');
      github.reset();

      await runLocSync(ctx);

      expect(github.requests).toEqual({ tree: 1, blob: 1, tarball: 0 });
      expect((await usage())!.items).toContainEqual(['npm', 'pg', 1, 1, 0]);
      expect((await usage())!.tree_sha).toBe('tree-v2');
    });

    it('stores an empty usage for a repo without commits, so it is not asked again', async () => {
      github.setEmpty(true);
      await runLocSync(ctx);

      expect(await usage()).toEqual({ tree_sha: 'empty', files_read: 0, readers: ['js', 'py', 'php'], total: 0, truncated: false, items: [] });
      expect(await storage.loc.listPending()).toEqual([]);
    });

    async function allShas() {
      return Promise.all(Object.values(SOURCES).map((content) => gitBlobSha(encoder.encode(content))));
    }
  });
});
