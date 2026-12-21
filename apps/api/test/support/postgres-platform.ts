import { SQL } from 'bun';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The query surface available inside a Workspace transaction. */
export type TenantSql = {
  unsafe<T = Record<string, unknown>>(query: string, values?: unknown[]): Promise<T[]>;
};

/**
 * A throwaway PostgreSQL database for one integration spec.
 *
 * It is created from DATABASE_URL, gets the repository migrations and seeds,
 * and is dropped afterwards. The name is random per run, so parallel spec
 * files and earlier runs never share state.
 */
export type TestDatabase = {
  readonly name: string;
  readonly url: string;
  readonly sql: SQL;
  applyMigrations(): Promise<void>;
  seed(file: string): Promise<void>;
  /**
   * Runs work in a transaction with app.workspace_id set, which is the only
   * way the application touches a tenant table (row-level security is forced
   * on the owner as well).
   */
  withWorkspace<T>(workspaceId: string, run: (sql: TenantSql) => Promise<T>): Promise<T>;
  createAppRole(): Promise<void>;
  drop(): Promise<void>;
};

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

export async function createTestDatabase(baseUrl: string): Promise<TestDatabase> {
  const name = `ostia_wave2_${process.pid}_${Math.random().toString(36).slice(2, 10)}`;
  const admin = new SQL(baseUrl);
  await admin.unsafe(`CREATE DATABASE "${name}"`);
  await admin.close();

  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const sql = new SQL(url.toString());

  return {
    name,
    url: url.toString(),
    sql,
    async applyMigrations(): Promise<void> {
      const directory = join(REPO_ROOT, 'packages/db/migrations');
      for (const file of readdirSync(directory)
        .filter((entry) => entry.endsWith('.sql'))
        .sort()) {
        await sql.unsafe(readFileSync(join(directory, file), 'utf8'));
      }
    },
    async seed(file: string): Promise<void> {
      await sql.unsafe(readFileSync(join(REPO_ROOT, 'packages/db/seeds', file), 'utf8'));
    },
    async withWorkspace<T>(
      workspaceId: string,
      run: (tenant: TenantSql) => Promise<T>,
    ): Promise<T> {
      return await sql.begin(async (transaction) => {
        await transaction.unsafe("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
        return await run(transaction as unknown as TenantSql);
      });
    },
    /**
     * A non-owner role for the row-level-security proof (ADR 0020: the app
     * connects as a non-owner). The cluster role is shared; the grants are
     * per database.
     */
    async createAppRole(): Promise<void> {
      await sql.unsafe(`DO $$
        BEGIN
          IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ostia_app') THEN
            CREATE ROLE ostia_app NOLOGIN;
          END IF;
        END
      $$;`);
      await sql.unsafe('GRANT USAGE ON SCHEMA public TO ostia_app');
      await sql.unsafe(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ostia_app',
      );
      await sql.unsafe('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ostia_app');
    },
    async drop(): Promise<void> {
      await sql.close();
      const admin = new SQL(baseUrl);
      await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.close();
    },
  };
}
