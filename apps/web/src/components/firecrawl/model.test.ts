import { describe, expect, test } from 'bun:test';
import type { InventoryReport } from '@ostia/contracts';
import { creditLabel, creditState, creditTone, resourceMetadata } from './model';

function report(overrides: Partial<InventoryReport> = {}): InventoryReport {
  return {
    resources: [
      { id: 'team', kind: 'firecrawl-account', name: 'Firecrawl team', metadata: { Credits: 750 } },
    ],
    headroom: 75,
    ...overrides,
  };
}

describe('Firecrawl workspace model', () => {
  test('an unavailable or unmeasured credit answer is never shown as full', () => {
    expect(creditState(undefined)).toBe('unavailable');
    expect(creditLabel(undefined)).toBe('Credits unavailable');
    expect(creditState(report({ headroom: 'unknown' }))).toBe('unmeasured');
    expect(creditLabel(report({ headroom: 'unknown' }))).toBe('Credits unverified for this team');
    expect(creditTone(report({ headroom: 'unknown' }))).toBe('unknown');
  });

  test('a measured answer maps headroom to a tone', () => {
    expect(creditLabel(report())).toBe('75% of team credits left');
    expect(creditTone(report())).toBe('ok');
    expect(creditTone(report({ headroom: 10 }))).toBe('low');
    expect(creditTone(report({ headroom: 0 }))).toBe('exhausted');
  });

  test('resource metadata keeps its pairs and drops nothing', () => {
    expect(resourceMetadata(report().resources[0])).toEqual([['Credits', '750']]);
    expect(resourceMetadata(undefined)).toEqual([]);
  });
});
