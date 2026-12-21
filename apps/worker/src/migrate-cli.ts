import { SQL } from 'bun';
import { defaultMigrationsDirectory, runMigrations } from './migrations';
import { postgresMigrationClient } from './postgres-client';

/**
 * The migration job the deploy pipeline runs before a new release starts.
 *
 * DATABASE_URL is the hosted PostgreSQL database for the target environment;
 * MIGRATIONS_DIR defaults to the repository's packages/db/migrations directory.
 */
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error(JSON.stringify({ event: 'migrations.failed', error: 'DATABASE_URL is not set' }));
  process.exit(1);
}

const directory = process.env.MIGRATIONS_DIR ?? defaultMigrationsDirectory();
const sql = new SQL(databaseUrl);
// The advisory lock and its release must run on the same connection.
const connection = await sql.reserve();
const client = postgresMigrationClient(connection);

try {
  const result = await runMigrations({
    client,
    directory,
    log: (line) => console.log(JSON.stringify({ event: 'migration', line })),
  });
  console.log(
    JSON.stringify({
      event: 'migrations.complete',
      applied: result.applied,
      skipped: result.skipped,
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      event: 'migrations.failed',
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exitCode = 1;
} finally {
  connection.release();
  await sql.close();
}
