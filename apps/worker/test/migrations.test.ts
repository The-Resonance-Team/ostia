import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultMigrationsDirectory, runMigrations, type MigrationClient } from '../src/migrations';

type Applied = { id: string; checksum: string };

/** Records every statement and keeps the applied-migration rows in memory. */
class FakeClient implements MigrationClient {
  readonly statements: string[] = [];
  applied: Applied[] = [];
  failOn?: string;

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    this.statements.push(sql);
    if (sql.startsWith('SELECT id, checksum FROM schema_migrations')) {
      return this.applied as T[];
    }
    if (sql.startsWith('INSERT INTO schema_migrations')) {
      this.applied.push({ id: String(params[0]), checksum: String(params[1]) });
    }
    return [] as T[];
  }

  async exec(sql: string): Promise<void> {
    this.statements.push(sql);
    if (this.failOn && sql.includes(this.failOn)) throw new Error('migration failed');
  }
}

function migrationsDir(files: Record<string, string>): string {
  const directory = mkdtempSync(join(tmpdir(), 'ostia-migrations-'));
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(directory, name), sql);
  return directory;
}

describe('defaultMigrationsDirectory', () => {
  test('resolves the repository packages/db/migrations, not a cwd-relative path', () => {
    const directory = defaultMigrationsDirectory();
    expect(directory).toBe(join(import.meta.dir, '../../../packages/db/migrations'));
    expect(existsSync(directory)).toBe(true);
  });
});

describe('runMigrations', () => {
  test('applies pending files in order and records their checksums', async () => {
    const directory = migrationsDir({
      '0002_second.sql': 'CREATE TABLE second (id int);',
      '0001_first.sql': 'CREATE TABLE first (id int);',
    });
    const client = new FakeClient();
    const result = await runMigrations({ client, directory });

    expect(result.applied).toEqual(['0001_first.sql', '0002_second.sql']);
    expect(result.skipped).toEqual([]);
    expect(client.applied.map((row) => row.id)).toEqual(['0001_first.sql', '0002_second.sql']);
    // The advisory lock is taken once and released even on success.
    expect(client.statements.filter((sql) => sql.includes('pg_advisory_lock'))).toHaveLength(1);
    expect(client.statements.filter((sql) => sql.includes('pg_advisory_unlock'))).toHaveLength(1);
    rmSync(directory, { recursive: true, force: true });
  });

  test('a second run skips everything', async () => {
    const directory = migrationsDir({ '0001_first.sql': 'CREATE TABLE first (id int);' });
    const client = new FakeClient();
    await runMigrations({ client, directory });
    const second = await runMigrations({ client, directory });
    expect(second).toEqual({ applied: [], skipped: ['0001_first.sql'] });
    rmSync(directory, { recursive: true, force: true });
  });

  test('an edited applied migration is rejected', async () => {
    const directory = migrationsDir({ '0001_first.sql': 'CREATE TABLE first (id int);' });
    const client = new FakeClient();
    await runMigrations({ client, directory });
    writeFileSync(join(directory, '0001_first.sql'), 'CREATE TABLE first (id bigint);');
    await expect(runMigrations({ client, directory })).rejects.toThrow(/Checksum mismatch/u);
    rmSync(directory, { recursive: true, force: true });
  });

  test('a failed migration rolls back and is not recorded', async () => {
    const directory = migrationsDir({ '0001_bad.sql': 'CREATE TABLE bad (id int);' });
    const client = new FakeClient();
    client.failOn = 'CREATE TABLE bad';
    await expect(runMigrations({ client, directory })).rejects.toThrow('migration failed');
    expect(client.applied).toEqual([]);
    expect(client.statements).toContain('BEGIN');
    expect(client.statements).toContain('ROLLBACK');
    expect(client.statements).not.toContain('COMMIT');
    rmSync(directory, { recursive: true, force: true });
  });

  test('an applied row without its file is rejected', async () => {
    const directory = migrationsDir({ '0001_first.sql': 'CREATE TABLE first (id int);' });
    const client = new FakeClient();
    await runMigrations({ client, directory });
    rmSync(join(directory, '0001_first.sql'));
    await expect(runMigrations({ client, directory })).rejects.toThrow(/missing from/u);
    rmSync(directory, { recursive: true, force: true });
  });
});
