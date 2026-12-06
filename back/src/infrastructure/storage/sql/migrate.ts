/**
 * Schema migrations for the SQL adapter. Runs at startup on Node; applies,
 * in order and each in its own transaction, the migrations a database has
 * not seen yet.
 *
 * To change the schema: update `../schema.ts`, then append a migration here
 * with the statements for each engine. Never edit a released migration.
 * Migrations must be idempotent: the baseline creates the current schema, so
 * on a new database every later migration finds its change already there.
 */
import type { Dialect, SqlClient } from './client';
import { baselineStatements, columnDefinition, createIndexes, createTable } from './ddl';
import type { CollectionName } from '../schema';

interface Migration {
  version: number;
  name: string;
  /** Given the client too, for changes that depend on what the database already has. */
  statements: (dialect: Dialect, db: SqlClient) => string[] | Promise<string[]>;
}

export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'baseline', statements: baselineStatements },
  {
    // Databases older than the baseline restricted ci_status to three values,
    // but it stores GitHub's run conclusion (success, failure, cancelled, ...).
    version: 2,
    name: 'ci_status_any_conclusion',
    statements: (dialect) => (dialect.name === 'postgres'
      ? ['ALTER TABLE repos DROP CONSTRAINT IF EXISTS repos_ci_status_check']
      : []),
  },
  {
    version: 3,
    name: 'traffic_history',
    statements: (dialect) => [
      createTable('repo_traffic_daily', dialect),
      createTable('repo_traffic_sources', dialect),
    ],
  },
  {
    version: 4,
    name: 'saved_views_signals_service_checks',
    statements: (dialect) => [
      createTable('saved_views', dialect),
      createTable('repo_signals', dialect),
      createTable('service_checks', dialect),
      ...createIndexes('service_checks'),
    ],
  },
  {
    version: 5,
    name: 'alerts_alert_channels',
    statements: (dialect) => [
      createTable('alerts', dialect),
      createTable('alert_channels', dialect),
      ...createIndexes('alerts'),
    ],
  },
  {
    version: 6,
    name: 'docs_missing',
    statements: async (dialect, db) => [
      ...await addColumn(db, 'repos', 'docs_missing'),
      ...await addColumn(db, 'repo_apps', 'docs_missing'),
    ],
  },
  {
    version: 7,
    name: 'growth_history',
    statements: (dialect) => [
      createTable('repo_commits', dialect),
      createTable('repo_pull_requests', dialect),
      createTable('growth_sync_state', dialect),
      ...createIndexes('repo_commits'),
      ...createIndexes('repo_pull_requests'),
    ],
  },
  {
    version: 8,
    name: 'star_history',
    statements: (dialect) => [createTable('repo_star_daily', dialect)],
  },
  {
    version: 9,
    name: 'exact_line_counts',
    statements: async (dialect, db) => [
      createTable('blob_line_counts', dialect),
      ...await addColumn(db, 'repos', 'total_lines'),
      ...await addColumn(db, 'repos', 'loc_breakdown'),
      ...await addColumn(db, 'repos', 'tree_sha'),
      ...await addColumn(db, 'repos', 'loc_tree_sha'),
      ...await addColumn(db, 'repos', 'loc_counted_at'),
      ...await addColumn(db, 'repo_apps', 'total_lines'),
      ...await addColumn(db, 'repo_apps', 'loc_breakdown'),
      ...await addColumn(db, 'repo_metrics_history', 'total_lines'),
      ...await addColumn(db, 'repo_metrics_history', 'loc_method'),
    ],
  },
  {
    version: 10,
    name: 'blob_imports',
    statements: (dialect) => [createTable('blob_imports', dialect)],
  },
];

async function columnExists(db: SqlClient, table: string, column: string): Promise<boolean> {
  const sql = db.dialect.name === 'postgres'
    ? `SELECT 1 AS found FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2`
    : `SELECT 1 AS found FROM pragma_table_info($1) WHERE name = $2`;
  return (await db.query(sql, [table, column])).length > 0;
}

/** `ALTER TABLE ... ADD COLUMN` unless the column is there (the baseline of a new database has it). */
async function addColumn(db: SqlClient, table: CollectionName, column: string): Promise<string[]> {
  if (await columnExists(db, table, column)) return [];
  return [`ALTER TABLE ${table} ADD COLUMN ${columnDefinition(table, column, db.dialect)}`];
}

const BOOKKEEPING = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`;

async function tableExists(db: SqlClient, table: string): Promise<boolean> {
  const sql = db.dialect.name === 'postgres'
    ? `SELECT 1 AS found FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1`
    : `SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = $1`;
  return (await db.query(sql, [table])).length > 0;
}

/** Brings the database to the latest schema version. Returns the versions it applied. */
export async function migrate(db: SqlClient): Promise<number[]> {
  await db.query(BOOKKEEPING);
  const rows = await db.query<{ version: number }>('SELECT version FROM schema_migrations');
  const applied = new Set(rows.map((r) => Number(r.version)));
  const record = (m: Migration) => ({
    sql: 'INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)',
    params: [m.version, m.name, new Date().toISOString()],
  });

  // A database created before migrations existed already has the baseline tables.
  if (applied.size === 0 && await tableExists(db, 'repos')) {
    await db.batch([record(MIGRATIONS[0])]);
    applied.add(MIGRATIONS[0].version);
  }

  const ran: number[] = [];
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    await db.batch([
      ...(await migration.statements(db.dialect, db)).map((sql) => ({ sql })),
      record(migration),
    ]);
    ran.push(migration.version);
  }
  return ran;
}

/**
 * Wraps a client so the first use runs the migrations, and every use waits
 * for them. Lets storage be created synchronously while setup is async.
 */
export function withMigrations(open: () => SqlClient | Promise<SqlClient>, dialect: Dialect): SqlClient {
  let ready: Promise<SqlClient> | undefined;
  const client = () => (ready ??= (async () => {
    const db = await open();
    await migrate(db);
    return db;
  })());

  return {
    dialect,
    query: async (sql, params) => (await client()).query(sql, params),
    queryOne: async (sql, params) => (await client()).queryOne(sql, params),
    batch: async (statements) => (await client()).batch(statements),
  };
}
