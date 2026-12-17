import { describe, expect, test } from 'bun:test';
import type { UpstashBandwidthReport, UpstashInventoryReport } from '@ostia/contracts';
import {
  bandwidthLabel,
  bandwidthState,
  bandwidthTone,
  formatBytes,
  unavailableServices,
} from './model';

const window = { startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2027-01-01T00:00:00.000Z' };

function bandwidth(overrides: Partial<UpstashBandwidthReport> = {}): UpstashBandwidthReport {
  return {
    configured: true,
    measured: true,
    usedBytes: 2 * 1024 ** 3,
    limitBytes: 10 * 1024 ** 3,
    headroomPercent: 80,
    databases: [],
    window,
    collectedAt: '2026-12-17T00:00:00Z',
    ...overrides,
  };
}

describe('Upstash workspace model', () => {
  test('formats bytes and keeps unmeasured distinct from zero', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(2 * 1024 ** 3)).toBe('2 GB');
    expect(formatBytes(null)).toBe('unmeasured');
  });

  test('an unmeasured report is never shown as a full allowance', () => {
    expect(bandwidthState(undefined)).toBe('unavailable');
    expect(bandwidthState(bandwidth({ measured: false }))).toBe('unmeasured');
    expect(bandwidthLabel(bandwidth({ measured: false, reason: 'counter unreadable' }))).toBe(
      'counter unreadable',
    );
    expect(bandwidthTone(bandwidth({ measured: false }))).toBe('unknown');
  });

  test('a measured report maps headroom to a tone', () => {
    expect(bandwidthLabel(bandwidth())).toBe('2 GB of 10 GB used');
    expect(bandwidthTone(bandwidth())).toBe('ok');
    expect(bandwidthTone(bandwidth({ headroomPercent: 10 }))).toBe('low');
    expect(bandwidthTone(bandwidth({ headroomPercent: 0 }))).toBe('exhausted');
  });

  test('unavailable services are listed with their reason', () => {
    const report: UpstashInventoryReport = {
      account: 'apps',
      services: [
        { service: 'redis', state: 'ok' },
        { service: 'vector', state: 'unavailable', message: 'denied' },
      ],
      resources: [],
      partial: true,
      warnings: ['Could not read Upstash vector. denied'],
    };
    expect(unavailableServices(report)).toEqual([
      { service: 'vector', state: 'unavailable', message: 'denied' },
    ]);
    expect(unavailableServices(undefined)).toEqual([]);
  });
});
