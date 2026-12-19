import { Database } from 'bun:sqlite';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import type {
  AnalyticsCollector,
  ControlChange,
  HealthSignal,
  InventoryQuery,
  QuotaObservation,
} from '@ostia/contracts';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { dataFile } from '../data-dir';
import { getHostedState } from '../hosted-state';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { DEFAULT_ACCOUNT } from '../credentials/credentials';
import { activeProviderNames, isProviderName, type ProviderName } from '../providers/provider';

type Change = Omit<ControlChange, 'id' | 'createdAt'>;
type LimitEntry = { subject: string; limit: string | null };
const HEALTH_GAP_MS = 15 * 60 * 1000;

@Injectable()
export class Observations implements OnModuleDestroy {
  private db?: Database;

  constructor(private readonly credentials: CredentialAdapters) {}

  private accountKey(provider: ProviderName, account: string) {
    if (account === DEFAULT_ACCOUNT) return DEFAULT_ACCOUNT;
    const identity = this.credentials.accountIdentity(provider, account);
    return `id:${createHash('sha256').update(identity).digest('hex')}`;
  }

  private local(): Database {
    if (this.db) return this.db;
    const path = dataFile('observations.sqlite');
    mkdirSync(dirname(path), { recursive: true });
    const db = new Database(path, { create: true });
    db.exec(`
      CREATE TABLE IF NOT EXISTS quota_observations (
        provider TEXT NOT NULL, account TEXT NOT NULL, capability TEXT NOT NULL,
        bucket TEXT NOT NULL, observed_at TEXT NOT NULL, headroom REAL, used INTEGER, quota_limit INTEGER, measurement TEXT,
        PRIMARY KEY (provider, account, capability, bucket)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS control_changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL, subject TEXT NOT NULL,
        before_value TEXT, after_value TEXT, actor TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS quota_limit_baseline (
        subject TEXT PRIMARY KEY, quota_limit TEXT
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS collector_runs (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        last_attempt_at TEXT, last_success_at TEXT, last_error_at TEXT, last_error TEXT
      );
      CREATE TABLE IF NOT EXISTS health_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        component TEXT NOT NULL, status TEXT NOT NULL, summary TEXT NOT NULL, checked_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS health_observations_component ON health_observations (component, id);
    `);
    const columns = db.query<{ name: string }, []>('PRAGMA table_info(quota_observations)').all();
    if (!columns.some(({ name }) => name === 'measurement'))
      db.run('ALTER TABLE quota_observations ADD COLUMN measurement TEXT');
    this.db = db;
    return db;
  }

  async history(query: InventoryQuery & { from: string; to: string }) {
    const hosted = getHostedState();
    type Entry = Required<InventoryQuery> & QuotaObservation;
    const accountKey =
      query.account !== undefined && query.provider && isProviderName(query.provider)
        ? this.accountKey(query.provider, query.account)
        : undefined;
    const rows = hosted
      ? await hosted.call<Entry[]>('quotaHistory', { ...query, account: accountKey })
      : (this.local()
          .query(
            `SELECT provider, account, capability, observed_at AS observedAt,
         headroom AS headroomPercent, used, quota_limit AS "limit", measurement
       FROM quota_observations WHERE bucket BETWEEN ?1 AND ?2
         AND (?3 IS NULL OR provider = ?3) AND (?4 IS NULL OR capability = ?4)
         AND (?5 IS NULL OR account = ?5) ORDER BY bucket`,
          )
          .all(
            query.from.slice(0, 13),
            query.to.slice(0, 13),
            query.provider ?? null,
            query.capability ?? null,
            accountKey ?? null,
          ) as (Omit<Entry, 'measurement'> & { measurement: string | null })[]);
    const labels = new Map<string, string>(
      activeProviderNames.flatMap((provider) =>
        this.credentials
          .accounts(provider)
          .map(
            (account) => [`${provider}/${this.accountKey(provider, account)}`, account] as const,
          ),
      ),
    );
    return rows.flatMap(({ measurement, ...row }): Entry[] => {
      const account = labels.get(`${row.provider}/${row.account}`);
      if (account === undefined) return [];
      return [
        {
          ...row,
          account,
          ...(measurement == null
            ? {}
            : {
                measurement:
                  typeof measurement === 'string'
                    ? (JSON.parse(measurement) as Entry['measurement'])
                    : measurement,
              }),
        },
      ];
    });
  }

  async recordQuotas(
    samples: (Required<InventoryQuery> & { provider: ProviderName; sample: QuotaObservation })[],
    observedAt: string,
  ) {
    const bucket = observedAt.slice(0, 13);
    const entries = samples.map((sample) => ({
      ...sample,
      account: this.accountKey(sample.provider, sample.account),
    }));
    const hosted = getHostedState();
    if (hosted) {
      for (let offset = 0; offset < entries.length; offset += 50) {
        await hosted.call('quotaObservationBatch', {
          entries: entries.slice(offset, offset + 50),
          bucket,
        });
      }
      return;
    }
    const db = this.local();
    db.transaction(() => {
      const upsert = db.query(`INSERT INTO quota_observations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (provider, account, capability, bucket) DO UPDATE SET
        observed_at = excluded.observed_at, headroom = excluded.headroom, used = excluded.used,
        quota_limit = excluded.quota_limit, measurement = excluded.measurement WHERE quota_observations.observed_at < excluded.observed_at`);
      for (const { provider, account, capability, sample } of entries)
        upsert.run(
          provider,
          account,
          capability,
          bucket,
          sample.observedAt,
          sample.headroomPercent,
          sample.used,
          sample.limit,
          sample.measurement ? JSON.stringify(sample.measurement) : null,
        );
    })();
  }

  /** Records one collector run: a success clears the last error, a failure keeps it. */
  async recordCollector(run: {
    attemptedAt: string;
    succeededAt?: string;
    error?: string;
  }): Promise<void> {
    const hosted = getHostedState();
    if (hosted) {
      await hosted.call('collectorRecord', run);
      return;
    }
    this.local().run(
      `INSERT INTO collector_runs (id, last_attempt_at, last_success_at, last_error_at, last_error)
      VALUES (1, ?1, ?2, CASE WHEN ?3 IS NULL THEN NULL ELSE ?1 END, ?3)
      ON CONFLICT (id) DO UPDATE SET
        last_attempt_at = excluded.last_attempt_at,
        last_success_at = coalesce(excluded.last_success_at, collector_runs.last_success_at),
        last_error_at = excluded.last_error_at,
        last_error = excluded.last_error`,
      [run.attemptedAt, run.succeededAt ?? null, run.error ?? null],
    );
  }

  /** The last collector run, or null when it has never recorded one. */
  async collector(): Promise<AnalyticsCollector | null> {
    const hosted = getHostedState();
    if (hosted) return hosted.call<AnalyticsCollector | null>('collectorState');
    const row = this.local()
      .query<AnalyticsCollector, []>(
        `SELECT last_attempt_at AS lastAttemptAt, last_success_at AS lastSuccessAt,
        last_error_at AS lastErrorAt, last_error AS lastError FROM collector_runs WHERE id = 1`,
      )
      .get();
    return row ?? null;
  }

  async health(current: HealthSignal[]): Promise<HealthSignal[]> {
    const cutoff = new Date(Date.now() - HEALTH_GAP_MS).toISOString();
    const oldest = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const hosted = getHostedState();
    if (hosted) return hosted.call('healthObservations', { current, cutoff, oldest });
    const db = this.local();
    return db.transaction(() => {
      db.run('DELETE FROM health_observations WHERE checked_at < ?', [oldest]);
      for (const signal of current) {
        db.run(
          `INSERT INTO health_observations (component, status, summary, checked_at)
          SELECT ?1, ?2, ?3, ?4
          WHERE NOT EXISTS (SELECT 1 FROM health_observations WHERE
            id = (SELECT max(id) FROM health_observations WHERE component = ?1)
            AND status = ?2 AND checked_at >= ?5)`,
          [signal.component, signal.status, signal.summary, signal.checkedAt, cutoff],
        );
      }
      return db
        .query(
          `SELECT component, status, summary, checked_at AS checkedAt
        FROM health_observations ORDER BY id DESC LIMIT 60`,
        )
        .all() as HealthSignal[];
    })();
  }

  async change(change: Change): Promise<void> {
    const hosted = getHostedState();
    if (hosted) {
      await hosted.call('controlChange', change);
      return;
    }
    this.insertChange(change, new Date().toISOString());
  }

  async changes(limits: LimitEntry[]): Promise<ControlChange[]> {
    const now = new Date().toISOString();
    const hosted = getHostedState();
    if (hosted) return hosted.call('controlChanges', { limits, now });
    const db = this.local();
    return db.transaction(() => {
      for (const { subject, limit } of limits) {
        const previous = db
          .query('SELECT quota_limit AS value FROM quota_limit_baseline WHERE subject = ?')
          .get(subject) as { value: string | null } | null;
        if (previous && previous.value !== limit) {
          this.insertChange(
            {
              category: 'quota-limit',
              subject,
              before: previous.value,
              after: limit,
              actor: 'Runtime configuration',
            },
            now,
          );
        }
        db.run(
          `INSERT INTO quota_limit_baseline VALUES (?, ?)
          ON CONFLICT (subject) DO UPDATE SET quota_limit = excluded.quota_limit
          WHERE quota_limit_baseline.quota_limit IS NOT excluded.quota_limit`,
          [subject, limit],
        );
      }
      return db
        .query(
          `SELECT id, category, subject, before_value AS "before",
        after_value AS "after", actor, created_at AS createdAt FROM control_changes
        ORDER BY id DESC LIMIT 100`,
        )
        .all() as ControlChange[];
    })();
  }

  onModuleDestroy(): void {
    this.db?.close();
  }

  private insertChange(change: Change, now: string): void {
    this.local().run(
      `INSERT INTO control_changes (category, subject, before_value, after_value, actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`,
      [change.category, change.subject, change.before, change.after, change.actor, now],
    );
  }
}
