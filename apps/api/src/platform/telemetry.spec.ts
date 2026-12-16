import { describe, expect, test } from 'bun:test';
import { Telemetry } from './telemetry';

describe('Telemetry', () => {
  test('writes one JSON line per record and keeps counters', () => {
    const lines: string[] = [];
    const telemetry = new Telemetry({
      sink: (line) => lines.push(line),
      now: () => new Date('2026-12-16T00:00:00.000Z'),
    });

    telemetry.log('info', 'api.started', { environment: 'test' });
    telemetry.count('http.requests');
    telemetry.count('http.requests');
    telemetry.count('http.responses.200', 3);

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({
      at: '2026-12-16T00:00:00.000Z',
      level: 'info',
      event: 'api.started',
      fields: { environment: 'test' },
    });
    expect(telemetry.snapshot().counters).toEqual({
      'http.requests': 2,
      'http.responses.200': 3,
    });
  });

  test('keeps the snapshot bounded', () => {
    const telemetry = new Telemetry({ limit: 2, sink: () => {} });
    telemetry.log('info', 'one');
    telemetry.log('info', 'two');
    telemetry.log('info', 'three');
    expect(telemetry.snapshot().recent.map((record) => record.event)).toEqual(['two', 'three']);
  });
});
