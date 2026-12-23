import type { BlobImports, BlobLineCount, LineTotals, LocPendingRepo } from '../../../application/ports/storage';
import type { SqlClient } from './client';

/** Rows per statement: well under every engine's limit on parameters. */
const CHUNK = 500;

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const toCount = (row: any): BlobLineCount => ({
  sha: row.sha,
  syntax: row.syntax,
  lines: Number(row.lines),
  code: Number(row.code),
  comments: Number(row.comments),
  blanks: Number(row.blanks),
});

export async function getBlobCounts(db: SqlClient, shas: string[]): Promise<BlobLineCount[]> {
  const unique = [...new Set(shas)];
  const rows: BlobLineCount[] = [];
  for (const part of chunks(unique)) {
    const placeholders = part.map((_, i) => `$${i + 1}`).join(', ');
    const found = await db.query(
      `SELECT sha, syntax, lines, code, comments, blanks FROM blob_line_counts WHERE sha IN (${placeholders})`,
      part,
    );
    rows.push(...found.map(toCount));
  }
  return rows;
}

export async function putBlobCounts(db: SqlClient, counts: BlobLineCount[]): Promise<void> {
  for (const part of chunks(counts, 100)) {
    const values = part.map((_, i) => {
      const n = i * 6;
      return `($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, $${n + 5}, $${n + 6})`;
    }).join(', ');
    await db.query(
      `INSERT INTO blob_line_counts (sha, syntax, lines, code, comments, blanks) VALUES ${values}
       ON CONFLICT (sha, syntax) DO NOTHING`,
      part.flatMap((c) => [c.sha, c.syntax, c.lines, c.code, c.comments, c.blanks]),
    );
  }
}

export async function getBlobImports(db: SqlClient, shas: string[]): Promise<BlobImports[]> {
  const rows: BlobImports[] = [];
  for (const part of chunks([...new Set(shas)])) {
    const placeholders = part.map((_, i) => `$${i + 1}`).join(', ');
    const found = await db.query<any>(`SELECT sha, reader, modules FROM blob_imports WHERE sha IN (${placeholders})`, part);
    rows.push(...found.map((row) => ({
      sha: row.sha,
      reader: row.reader,
      modules: typeof row.modules === 'string' ? JSON.parse(row.modules) : row.modules ?? [],
    })));
  }
  return rows;
}

export async function putBlobImports(db: SqlClient, imports: BlobImports[]): Promise<void> {
  for (const part of chunks(imports, 100)) {
    const values = part.map((_, i) => `($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`).join(', ');
    await db.query(
      `INSERT INTO blob_imports (sha, reader, modules) VALUES ${values} ON CONFLICT (sha, reader) DO NOTHING`,
      part.flatMap((row) => [row.sha, row.reader, JSON.stringify(row.modules)]),
    );
  }
}

/** Also the repos whose imports were read before PHP was, which did not say what they were read with. */
export async function listPending(db: SqlClient): Promise<LocPendingRepo[]> {
  const rows = await db.query<any>(`
    SELECT full_name, default_branch, repo_size_kb, loc_tree_sha FROM repos
    WHERE (is_deleted = false OR is_deleted IS NULL)
      AND (loc_tree_sha IS NULL OR (tree_sha IS NOT NULL AND tree_sha <> loc_tree_sha)
        OR NOT EXISTS (SELECT 1 FROM repo_signals s WHERE s.full_name = repos.full_name AND s.kind = 'usage'
          AND CAST(s.data AS TEXT) LIKE '%"readers"%'))
    ORDER BY full_name
  `);
  return rows.map((r) => ({
    full_name: r.full_name,
    default_branch: r.default_branch || 'main',
    repo_size_kb: r.repo_size_kb === null ? null : Number(r.repo_size_kb),
    loc_tree_sha: r.loc_tree_sha ?? null,
  }));
}

export async function saveRepoLines(db: SqlClient, fullName: string, treeSha: string, totals: LineTotals): Promise<void> {
  await db.query(`
    UPDATE repos SET loc = $1, total_lines = $2, file_count = $3, loc_breakdown = $4,
      loc_tree_sha = $5, loc_counted_at = ${db.dialect.now}
    WHERE full_name = $6
  `, [totals.loc, totals.totalLines, totals.fileCount, JSON.stringify(totals.breakdown), treeSha, fullName]);
}

export async function saveAppLines(db: SqlClient, slug: string, totals: LineTotals): Promise<void> {
  await db.query(`
    UPDATE repo_apps SET loc = $1, total_lines = $2, file_count = $3, loc_breakdown = $4
    WHERE slug = $5
  `, [totals.loc, totals.totalLines, totals.fileCount, JSON.stringify(totals.breakdown), slug]);
}
