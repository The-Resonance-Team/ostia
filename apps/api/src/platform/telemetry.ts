import { Injectable } from '@nestjs/common';

export type TelemetryLevel = 'debug' | 'info' | 'warn' | 'error';

/** One structured log record. Fields are metadata only: never bodies or credentials. */
export type TelemetryRecord = {
  at: string;
  level: TelemetryLevel;
  event: string;
  fields: Record<string, unknown>;
};

export type TelemetryOptions = {
  /** How many recent records snapshot() keeps. */
  limit?: number;
  /** Where a record line goes; stdout by default, a collector in tests. */
  sink?: (line: string) => void;
  /** Clock override for deterministic tests. */
  now?: () => Date;
};

/**
 * Process-wide telemetry: structured JSON logs plus counters.
 *
 * Wave 1.2 wires the seam, not an exporter. A hosted collector (OTLP or the
 * platform's log drain) plugs in as another sink when the hosting platform's
 * collector is configured (ADR 0019); callers keep using log() and count().
 */
@Injectable()
export class Telemetry {
  private readonly records: TelemetryRecord[] = [];
  private readonly counters = new Map<string, number>();
  private readonly limit: number;
  private readonly sink: (line: string) => void;
  private readonly now: () => Date;

  constructor(options: TelemetryOptions = {}) {
    this.limit = options.limit ?? 200;
    this.sink = options.sink ?? ((line) => console.log(line));
    this.now = options.now ?? (() => new Date());
  }

  log(level: TelemetryLevel, event: string, fields: Record<string, unknown> = {}): void {
    const record: TelemetryRecord = {
      at: this.now().toISOString(),
      level,
      event,
      fields,
    };
    this.records.push(record);
    if (this.records.length > this.limit) this.records.shift();
    this.sink(JSON.stringify(record));
  }

  count(name: string, value = 1): void {
    this.counters.set(name, (this.counters.get(name) ?? 0) + value);
  }

  snapshot(): { counters: Record<string, number>; recent: TelemetryRecord[] } {
    return {
      counters: Object.fromEntries(this.counters),
      recent: [...this.records],
    };
  }
}
