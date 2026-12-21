import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The small database surface the migration runner needs. */
export type MigrationClient = {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs a migration body; defaults to query() when the client has no exec(). */
  exec?(sql: string): Promise<void>;
  /** Uses the driver's transaction when it has one, BEGIN/COMMIT otherwise. */
  transaction?<T>(run: (client: MigrationClient) => Promise<T>): Promise<T>;
};

export type Migration = {
  /** File name, e.g. 0001_create_workspaces.sql. */
  id: string;
  checksum: string;
  sql: string;
};

export type MigrationResult = {
  applied: string[];
  skipped: string[];
};

export type MigrationOptions = {
  client: MigrationClient;
  directory: string;
  log?: (line: string) => void;
};

export const MIGRATIONS_TABLE = 'schema_migrations';
/** One advisory lock serializes every migration job against the same database. */
export const MIGRATION_LOCK = 'ostia.schema_migrations';

/**
 * The repository migration directory.
 *
 * Resolved from this module instead of the process cwd: the deploy job runs
 * the CLI from apps/worker, where a relative packages/db/migrations does not exist.
 */
export function defaultMigrationsDirectory(): string {
  return fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));
}

/**
 * Reads every *.sql file in the directory, sorted by file name.
 *
 * The file name is the migration id and the SHA-256 of its content is the
 * checksum: an applied migration that is edited later is rejected instead of
 * silently diverging from what the database ran.
 */
export function loadMigrations(directory: string): Migration[] {
  if (!existsSync(directory)) {
    throw new Error('Migrations directory does not exist: ' + directory);
  }
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => {
      const sql = readFileSync(join(directory, name), 'utf8');
      return {
        id: name,
        checksum: createHash('sha256').update(sql).digest('hex'),
        sql,
      };
    });
}

async function inTransaction<T>(
  client: MigrationClient,
  run: (client: MigrationClient) => Promise<T>,
): Promise<T> {
  if (client.transaction) return client.transaction(run);
  await client.query('BEGIN');
  try {
    const value = await run(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/**
 * Applies pending migrations in file order, one transaction per migration.
 *
 * Already-applied migrations are skipped when their checksum matches. A
 * checksum mismatch, a failed migration, or an applied row whose file is gone
 * fails the job: the deploy must not continue against unknown schema.
 */
export async function runMigrations(options: MigrationOptions): Promise<MigrationResult> {
  const { client, directory, log = () => {} } = options;
  const migrations = loadMigrations(directory);

  await client.query(
    'CREATE TABLE IF NOT EXISTS ' +
      MIGRATIONS_TABLE +
      ' (id text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  await client.query('SELECT pg_advisory_lock(hashtext($1))', [MIGRATION_LOCK]);

  try {
    const rows = await client.query<{ id: string; checksum: string }>(
      'SELECT id, checksum FROM ' + MIGRATIONS_TABLE + ' ORDER BY id',
    );
    const recorded = new Map(rows.map((row) => [row.id, row.checksum]));
    const applied: string[] = [];
    const skipped: string[] = [];

    for (const migration of migrations) {
      const previous = recorded.get(migration.id);
      if (previous !== undefined) {
        if (previous !== migration.checksum) {
          throw new Error(
            'Checksum mismatch for applied migration ' +
              migration.id +
              ': the file changed after it ran. Add a new migration instead.',
          );
        }
        skipped.push(migration.id);
        continue;
      }

      log('applying ' + migration.id);
      await inTransaction(client, async (transaction) => {
        if (transaction.exec) await transaction.exec(migration.sql);
        else await transaction.query(migration.sql);
        await transaction.query(
          'INSERT INTO ' + MIGRATIONS_TABLE + ' (id, checksum) VALUES ($1, $2)',
          [migration.id, migration.checksum],
        );
      });
      recorded.set(migration.id, migration.checksum);
      applied.push(migration.id);
    }

    const known = new Set(migrations.map((migration) => migration.id));
    const orphaned = [...recorded.keys()].filter((id) => !known.has(id));
    if (orphaned.length > 0) {
      throw new Error(
        'Applied migrations are missing from ' +
          directory +
          ': ' +
          orphaned.join(', ') +
          '. Restore the files before deploying.',
      );
    }

    return { applied, skipped };
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtext($1))', [MIGRATION_LOCK]);
  }
}
