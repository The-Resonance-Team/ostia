import { SQL } from 'bun';

/**
 * The small query surface the stores need.
 *
 * Stores depend on this instead of Bun's SQL so a test can hand them a
 * transaction (which is where app.workspace_id is set) without opening a
 * second connection.
 */
export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

class BunQueryable implements Queryable {
  constructor(private readonly sql: SQL) {}

  async query<T>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.sql.unsafe(text, params as never[])) as T[];
  }
}

/**
 * The PostgreSQL handle of one process.
 *
 * The connection is created lazily so the API can boot (and answer health
 * checks) without a database URL; the first real query then fails loudly
 * instead of silently using an empty store.
 */
export class SqlDatabase implements Queryable {
  private client?: SQL;

  constructor(private readonly url: string | undefined) {}

  private get sql(): SQL {
    if (!this.client) {
      if (!this.url) throw new Error('DATABASE_URL is not configured');
      this.client = new SQL(this.url);
    }
    return this.client;
  }

  async query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.sql.unsafe(text, params as never[])) as T[];
  }

  /** One transaction on one connection, so SET LOCAL is visible to every statement in it. */
  async transaction<T>(run: (db: Queryable) => Promise<T>): Promise<T> {
    return (await this.sql.begin(async (transaction) =>
      run(new BunQueryable(transaction as unknown as SQL)),
    )) as T;
  }

  /**
   * Runs `run` inside a transaction whose app.workspace_id is `workspaceId`.
   *
   * Row-level security reads that setting; SET LOCAL (set_config with
   * is_local=true) scopes it to this transaction only, never the pooled
   * session (ADR 0020).
   */
  async withWorkspace<T>(workspaceId: string, run: (db: Queryable) => Promise<T>): Promise<T> {
    return await this.transaction(async (db) => {
      await db.query('select set_config($1, $2, true)', ['app.workspace_id', workspaceId]);
      return await run(db);
    });
  }

  /** The underlying pool, for migrations and tests. */
  raw(): SQL {
    return this.sql;
  }

  async close(): Promise<void> {
    await this.client?.close();
    this.client = undefined;
  }
}
