import { readFileSync } from 'node:fs';
import { asRecord } from './format';

/** A row that cannot be keyed is quarantined under its position, not dropped. */
export class SourceRowError extends Error {
  constructor(
    message: string,
    readonly index: number,
  ) {
    super(message);
    this.name = 'SourceRowError';
  }
}

/** Parses one JSONL part file into row objects. */
export function readTableRows(path: string): Record<string, unknown>[] {
  const text = readFileSync(path, 'utf8');
  const rows: Record<string, unknown>[] = [];
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    if (line === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      throw new SourceRowError('Row ' + index + ' is not JSON: ' + String(error), index);
    }
    rows.push(asRecord(parsed, 'row ' + index));
  }
  return rows;
}

/** Reads one exported local-storage file. */
export function readLocalFile(path: string): Buffer {
  return readFileSync(path);
}

function part(unit: string, row: Record<string, unknown>, fields: string[]): string {
  const values = fields.map((field) => {
    const value = row[field];
    if (value === null || value === undefined || value === '') {
      throw new Error(unit + ' row is missing ' + field);
    }
    return String(value);
  });
  return values.join('/');
}

/**
 * The stable key of one source row.
 *
 * It is the source primary key (or a composite of it), never a row number, so
 * a resumed or repeated import recognizes the same record.
 */
export function sourceKeyOf(table: string, row: Record<string, unknown>): string {
  switch (table) {
    case 'provider_accounts':
      return part('provider_accounts', row, ['provider', 'id']);
    case 'credentials':
      return part('credentials', row, ['provider', 'account_id', 'capability', 'field']);
    case 'quota_counts':
      return part('quota_counts', row, ['provider', 'account_id', 'capability']);
    case 'exhausted_quotas':
      return part('exhausted_quotas', row, ['provider', 'account_id', 'capability']);
    case 'quota_observations':
      return part('quota_observations', row, ['provider', 'account', 'capability', 'bucket']);
    case 'quota_limit_baseline': {
      const subject = row.subject;
      if (typeof subject !== 'string' || subject === '')
        throw new Error('quota_limit_baseline needs a subject');
      return subject;
    }
    case 'routing_decisions':
    case 'control_changes':
    case 'health_observations':
    case 'access_keys':
      return part(table, row, ['id']);
    case 'control_records':
      return part('control_records', row, ['collection', 'key']);
    case 'quota_window':
    case 'routing_state':
    case 'collector_runs':
      return 'singleton';
    default:
      throw new Error('Unknown source table: ' + table);
  }
}
