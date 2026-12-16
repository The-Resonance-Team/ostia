import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { dataFile } from '../data-dir';
import { getHostedState } from '../hosted-state';

type Collection =
  | 'allowances'
  | 'credential-checks'
  | 'credential-check-runs'
  | 'drift'
  | 'flow-instances'
  | 'key-retirements'
  | 'key-rotations'
  | 'mcp-authorizations'
  | 'runs';
export type ControlRecord<T> = { key: string; version: number; value: T };
type StoredRecord = ControlRecord<string>;

@Injectable()
export class ControlRecords implements OnModuleDestroy {
  private db?: Database;

  private local() {
    if (this.db) return this.db;
    const path = dataFile('control-records.sqlite');
    mkdirSync(dirname(path), { recursive: true });
    const db = new Database(path);
    db.exec(`CREATE TABLE IF NOT EXISTS control_records (
      collection TEXT NOT NULL, key TEXT NOT NULL, version INTEGER NOT NULL,
      value TEXT NOT NULL, changed_at INTEGER NOT NULL, PRIMARY KEY (collection, key)
    ) WITHOUT ROWID`);
    return (this.db = db);
  }

  async read<T>(collection: Collection, key: string): Promise<ControlRecord<T> | undefined> {
    const state = getHostedState();
    const row = state
      ? await state.call<StoredRecord | null>('recordRead', { collection, key })
      : this.local()
          .query<StoredRecord, [string, string]>(
            'SELECT key, version, value FROM control_records WHERE collection = ? AND key = ?',
          )
          .get(collection, key);
    return row ? { ...row, value: JSON.parse(row.value) as T } : undefined;
  }

  async list<T>(collection: Collection, prefix = '', after?: string): Promise<ControlRecord<T>[]> {
    const state = getHostedState();
    const rows = state
      ? await state.call<StoredRecord[]>('recordList', { collection, prefix, after })
      : after !== undefined
        ? this.local()
            .query<StoredRecord, [string, string, string]>(
              'SELECT key, version, value FROM control_records WHERE collection = ?1 AND key > ?3 AND substr(key, 1, length(?2)) = ?2 ORDER BY key LIMIT 200',
            )
            .all(collection, prefix, after)
        : this.local()
            .query<StoredRecord, [string, string]>(
              'SELECT key, version, value FROM control_records WHERE collection = ?1 AND substr(key, 1, length(?2)) = ?2 ORDER BY changed_at DESC LIMIT 200',
            )
            .all(collection, prefix);
    return rows.map((row) => ({ ...row, value: JSON.parse(row.value) as T }));
  }

  async listAll<T>(collection: Collection, prefix = '') {
    const entries: ControlRecord<T>[] = [];
    let after = '';
    for (;;) {
      const page = await this.list<T>(collection, prefix, after);
      entries.push(...page);
      const last = page.at(-1);
      if (!last || page.length < 200) return entries;
      after = last.key;
    }
  }

  async write<T>(collection: Collection, key: string, expected: number, value: T) {
    const state = getHostedState();
    const encoded = JSON.stringify(value);
    const changedAt = Date.now();
    if (state) {
      return state.call<boolean>('recordWrite', {
        collection,
        key,
        expected,
        value: encoded,
        changedAt,
      });
    }
    const db = this.local();
    const result =
      expected === 0
        ? db.run('INSERT INTO control_records VALUES (?, ?, 1, ?, ?) ON CONFLICT DO NOTHING', [
            collection,
            key,
            encoded,
            changedAt,
          ])
        : db.run(
            'UPDATE control_records SET version = version + 1, value = ?, changed_at = ? WHERE collection = ? AND key = ? AND version = ?',
            [encoded, changedAt, collection, key, expected],
          );
    return result.changes === 1;
  }

  onModuleDestroy() {
    this.db?.close();
    this.db = undefined;
  }
}
