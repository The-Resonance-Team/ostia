import { SQL } from 'bun';
import { join } from 'node:path';

/** The local rehearsal substrate from the task: PostgreSQL 17, role ostia. */
export const DEFAULT_ADMIN_URL = 'postgres://ostia:ostia@127.0.0.1:5433/ostia_test';

const DATABASE_NAME = /^[a-z][a-z0-9_]{0,62}$/u;

export function assertDatabaseName(name: string): void {
  if (!DATABASE_NAME.test(name)) {
    throw new Error('A rehearsal database name must match ' + DATABASE_NAME.source);
  }
}

/** The URL of one database on the same server as the admin URL. */
export function databaseUrl(adminUrl: string, name: string): string {
  assertDatabaseName(name);
  const url = new URL(adminUrl);
  url.pathname = '/' + name;
  return url.toString();
}

/** Drops and recreates one rehearsal database, so every run starts empty. */
export async function recreateDatabase(adminUrl: string, name: string): Promise<void> {
  assertDatabaseName(name);
  const sql = new SQL(adminUrl, { max: 1 });
  try {
    await sql.unsafe('DROP DATABASE IF EXISTS "' + name + '" WITH (FORCE)');
    await sql.unsafe('CREATE DATABASE "' + name + '"');
  } finally {
    await sql.close();
  }
}

export async function dropDatabase(adminUrl: string, name: string): Promise<boolean> {
  assertDatabaseName(name);
  const sql = new SQL(adminUrl, { max: 1 });
  try {
    const rows = (await sql.unsafe('SELECT 1 FROM pg_database WHERE datname = $1', [
      name,
    ])) as unknown[];
    if (rows.length === 0) return false;
    await sql.unsafe('DROP DATABASE IF EXISTS "' + name + '" WITH (FORCE)');
    return true;
  } finally {
    await sql.close();
  }
}

/**
 * Runs the deploy migration job against one database and measures it.
 *
 * The rehearsal uses the same entry point as a release (`bun run migrate` in
 * apps/worker), so the schema it imports into is the deployed one, not a test
 * shortcut.
 */
export function migrate(repoRoot: string, url: string): { durationMs: number; output: string } {
  const started = performance.now();
  const proc = Bun.spawnSync({
    cmd: ['bun', 'run', 'migrate'],
    cwd: join(repoRoot, 'apps/worker'),
    env: { ...process.env, DATABASE_URL: url },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const durationMs = performance.now() - started;
  const output = proc.stdout.toString() + proc.stderr.toString();
  if (proc.exitCode !== 0) throw new Error('The migration job failed: ' + output);
  return { durationMs, output: output.trim() };
}

/** Every table a restore must prove, read-model and import bookkeeping included. */
export const FINGERPRINT_TABLES = [
  'workspaces',
  'users',
  'workspace_memberships',
  'workspace_domains',
  'identity_sessions',
  'auth_handoff_codes',
  'sessions',
  'gateway_keys',
  'mcp_oauth_grants',
  'audit_events',
  'credentials',
  'quota_snapshots',
  'quota_counters',
  'quota_reservations',
  'quota_ledger',
  'quota_admissions',
  'flow_catalog_versions',
  'flow_definitions',
  'flow_reserved_ids',
  'flow_transitions',
  'flow_keys',
  'flow_key_operations',
  'jobs',
  'job_effects',
  'audit_outbox',
  'cloudflare_r2_keys',
  'cloudflare_r2_runs',
  'control_preferences',
  'account_metadata',
  'collector_runs',
  'import_runs',
  'import_ledger',
  'import_review_queue',
  'import_quarantine',
  'account_identities',
  'schema_migrations',
] as const;

export type TableFingerprint = { count: number; checksum: string };
export type Fingerprint = Record<string, TableFingerprint>;

/** Runs a query inside the tenant context the row-level-security policies need. */
export async function withWorkspace<T>(
  sql: SQL,
  workspaceId: string | undefined,
  run: (tx: SQL) => Promise<T>,
): Promise<T> {
  return (await sql.begin(async (tx) => {
    const client = tx as unknown as SQL;
    if (workspaceId !== undefined) {
      await client.unsafe("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
    }
    return await run(client);
  })) as T;
}

export async function workspaceIdOf(sql: SQL, slug: string): Promise<string | undefined> {
  const rows = (await sql.unsafe('SELECT id FROM workspaces WHERE slug = $1', [slug])) as {
    id: string;
  }[];
  return rows[0]?.id;
}

async function tableFingerprint(tx: SQL, table: string): Promise<TableFingerprint> {
  const rows = (await tx.unsafe(
    'SELECT count(*)::int AS count, coalesce(md5(string_agg(line, $1 ORDER BY line)), $2) AS checksum' +
      ' FROM (SELECT t::text AS line FROM "' +
      table +
      '" t) s',
    ['|', ''],
  )) as TableFingerprint[];
  return rows[0] ?? { count: 0, checksum: '' };
}

/**
 * Counts and checksums every table, so two states can be compared exactly.
 *
 * The checksum covers each row's full text form in sorted order: a changed
 * value, a duplicated row or a lost row changes it, and it is stable across a
 * dump and restore because it does not depend on physical order.
 */
export async function fingerprint(url: string, slug: string): Promise<Fingerprint> {
  const sql = new SQL(url, { max: 1 });
  try {
    const workspaceId = await workspaceIdOf(sql, slug);
    return await withWorkspace(sql, workspaceId, async (tx) => {
      const result: Fingerprint = {};
      for (const table of FINGERPRINT_TABLES) result[table] = await tableFingerprint(tx, table);
      return result;
    });
  } finally {
    await sql.close();
  }
}

export type FingerprintDiff = { table: string; before: TableFingerprint; after: TableFingerprint };

/** Tables whose count or checksum changed between two fingerprints. */
export function diffFingerprints(before: Fingerprint, after: Fingerprint): FingerprintDiff[] {
  const tables = new Set([...Object.keys(before), ...Object.keys(after)]);
  const differences: FingerprintDiff[] = [];
  for (const table of [...tables].sort()) {
    const a = before[table] ?? { count: 0, checksum: '' };
    const b = after[table] ?? { count: 0, checksum: '' };
    if (a.count !== b.count || a.checksum !== b.checksum) {
      differences.push({ table, before: a, after: b });
    }
  }
  return differences;
}
