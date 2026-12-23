/** In-memory store for line counts: the blob cache and the totals written to repos and apps. */
import type { BlobLineCount, LocStore } from '../../../application/ports/storage';
import { clone, compareText, type MemoryDb } from './db';

const key = (sha: string, syntax: string) => `${sha}:${syntax}`;

export function createLocStore(db: MemoryDb): LocStore {
  return {
    async getBlobCounts(shas) {
      const wanted = new Set(shas);
      return db.table('blob_line_counts')
        .filter((r) => wanted.has(r.sha))
        .map((r): BlobLineCount => ({
          sha: r.sha, syntax: r.syntax, lines: r.lines, code: r.code, comments: r.comments, blanks: r.blanks,
        }));
    },

    async putBlobCounts(rows) {
      if (rows.length === 0) return;
      const known = new Set(db.table('blob_line_counts').map((r) => key(r.sha, r.syntax)));
      for (const row of rows) {
        if (known.has(key(row.sha, row.syntax))) continue;
        known.add(key(row.sha, row.syntax));
        db.insert('blob_line_counts', {
          sha: row.sha, syntax: row.syntax, lines: row.lines, code: row.code, comments: row.comments, blanks: row.blanks,
        });
      }
      await db.commit();
    },

    async getBlobImports(shas) {
      const wanted = new Set(shas);
      return db.table('blob_imports')
        .filter((r) => wanted.has(r.sha))
        .map((r) => ({ sha: r.sha, reader: r.reader, modules: clone(r.modules ?? []) }));
    },

    async putBlobImports(rows) {
      if (rows.length === 0) return;
      const known = new Set(db.table('blob_imports').map((r) => key(r.sha, r.reader)));
      for (const row of rows) {
        if (known.has(key(row.sha, row.reader))) continue;
        known.add(key(row.sha, row.reader));
        db.insert('blob_imports', { sha: row.sha, reader: row.reader, modules: clone(row.modules) });
      }
      await db.commit();
    },

    async listPending() {
      const withUsage = new Set(db.table('repo_signals').filter((s) => s.kind === 'usage' && s.data?.readers).map((s) => s.full_name));
      return db.table('repos')
        .filter((r) => r.is_deleted !== true
          && (r.loc_tree_sha == null || (r.tree_sha != null && r.tree_sha !== r.loc_tree_sha) || !withUsage.has(r.full_name)))
        .sort((a, b) => compareText(a.full_name, b.full_name))
        .map((r) => ({
          full_name: r.full_name,
          default_branch: r.default_branch || 'main',
          repo_size_kb: r.repo_size_kb ?? null,
          loc_tree_sha: r.loc_tree_sha ?? null,
        }));
    },

    async saveRepoLines(fullName, treeSha, totals) {
      const repo = db.table('repos').find((r) => r.full_name === fullName);
      if (!repo) return;
      db.update('repos', repo, {
        loc: totals.loc, total_lines: totals.totalLines, file_count: totals.fileCount,
        loc_breakdown: clone(totals.breakdown), loc_tree_sha: treeSha, loc_counted_at: db.now(),
      });
      await db.commit();
    },

    async saveAppLines(slug, totals) {
      const app = db.table('repo_apps').find((a) => a.slug === slug);
      if (!app) return;
      db.update('repo_apps', app, {
        loc: totals.loc, total_lines: totals.totalLines, file_count: totals.fileCount,
        loc_breakdown: clone(totals.breakdown),
      });
      await db.commit();
    },
  };
}
