import type { SQL } from 'bun';
import type { MigrationClient } from './migrations';

type SqlLike = { unsafe(text: string, params?: never[]): Promise<unknown> };

function wrap(query: SqlLike): MigrationClient {
  return {
    async query<T>(text: string, params: unknown[] = []): Promise<T[]> {
      return (await query.unsafe(text, params as never[])) as T[];
    },
    async exec(text: string): Promise<void> {
      await query.unsafe(text);
    },
  };
}

/**
 * Adapts Bun's PostgreSQL client to the migration runner.
 *
 * The driver owns transactions (sql.begin): a pooled connection refuses a raw
 * BEGIN, and the runner then gets a real per-migration transaction.
 */
export function postgresMigrationClient(sql: SQL): MigrationClient {
  const client = wrap(sql as unknown as SqlLike);
  return {
    ...client,
    async transaction<T>(run: (transaction: MigrationClient) => Promise<T>): Promise<T> {
      return (await sql.begin(async (transaction) =>
        run(wrap(transaction as unknown as SqlLike)),
      )) as T;
    },
  };
}
