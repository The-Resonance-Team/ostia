import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SQL } from 'bun';
import { runMigrations, type MigrationClient } from '../src/migrations';
import { postgresMigrationClient } from '../src/postgres-client';

const url = process.env.TEST_DATABASE_URL;

// The CI integration lane supplies a throwaway PostgreSQL service; a local run
// without one skips instead of pretending to pass.
describe.skipIf(!url)('migrations against PostgreSQL', () => {
  let sql: SQL;
  let connection: Awaited<ReturnType<SQL['reserve']>>;
  let client: MigrationClient;
  let directory: string;

  beforeAll(async () => {
    sql = new SQL(url!);
    // One reserved connection for the whole run: the advisory lock is
    // session-scoped, so lock, migrations and unlock must share it.
    connection = await sql.reserve();
    client = postgresMigrationClient(connection);
    await sql.unsafe('DROP TABLE IF EXISTS schema_migrations');
    await sql.unsafe('DROP TABLE IF EXISTS migration_probe');
    directory = mkdtempSync(join(tmpdir(), 'ostia-pg-migrations-'));
  });

  afterAll(async () => {
    if (!sql) return;
    await sql.unsafe('DROP TABLE IF EXISTS schema_migrations');
    await sql.unsafe('DROP TABLE IF EXISTS migration_probe');
    connection?.release();
    await sql.close();
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  test('applies, is idempotent, and rejects a changed file', async () => {
    writeFileSync(
      join(directory, '0001_probe.sql'),
      'CREATE TABLE migration_probe (id integer PRIMARY KEY);',
    );
    writeFileSync(join(directory, '0002_seed.sql'), 'INSERT INTO migration_probe (id) VALUES (1);');

    const first = await runMigrations({ client, directory });
    expect(first.applied).toEqual(['0001_probe.sql', '0002_seed.sql']);

    const second = await runMigrations({ client, directory });
    expect(second).toEqual({ applied: [], skipped: ['0001_probe.sql', '0002_seed.sql'] });

    const rows = await sql.unsafe('SELECT id FROM migration_probe');
    expect(rows).toEqual([{ id: 1 }]);

    writeFileSync(join(directory, '0002_seed.sql'), 'INSERT INTO migration_probe (id) VALUES (2);');
    await expect(runMigrations({ client, directory })).rejects.toThrow(/Checksum mismatch/u);
  }, 30_000);
});
