import { describe, expect, test } from 'bun:test';
import type { NeonInventoryReport } from '@ostia/contracts';
import { inventoryLabel, inventoryState, resourceMetadata, verificationTone } from './model';

const report = (overrides: Partial<NeonInventoryReport>): NeonInventoryReport => ({
  account: 'apps',
  services: [{ service: 'database', state: 'ok' }],
  resources: [],
  partial: false,
  warnings: [],
  pages: 1,
  ...overrides,
});

describe('Neon workspace model', () => {
  test('an unavailable or partial inventory is never shown as ready', () => {
    expect(inventoryState(undefined)).toBe('unavailable');
    expect(inventoryState(report({ partial: true }))).toBe('partial');
    expect(inventoryState(report({}))).toBe('empty');
    expect(
      inventoryState(
        report({ resources: [{ id: 'p1', service: 'database', kind: 'neon-project' }] }),
      ),
    ).toBe('ready');
  });

  test('the label keeps the page count and the partial warning', () => {
    expect(inventoryLabel(report({ pages: 3 }))).toBe('0 project(s) in 3 page(s)');
    expect(inventoryLabel(report({ partial: true }))).toMatch(/Partial inventory/u);
    expect(inventoryLabel(undefined)).toBe('Project inventory unavailable');
  });

  test('metadata keeps every pair and stringifies arrays', () => {
    expect(
      resourceMetadata({
        id: 'p1',
        service: 'database',
        kind: 'neon-project',
        metadata: { Region: 'aws-us-east-2', Version: 17, Tags: ['a', 'b'] },
      }),
    ).toEqual([
      ['Region', 'aws-us-east-2'],
      ['Version', '17'],
      ['Tags', 'a, b'],
    ]);
  });

  test('only a verified read is ok', () => {
    expect(verificationTone(undefined)).toBe('unknown');
    expect(verificationTone({ state: 'verified', message: '', checkedAt: '' })).toBe('ok');
    expect(verificationTone({ state: 'rejected', message: '', checkedAt: '' })).toBe('rejected');
    expect(verificationTone({ state: 'unavailable', message: '', checkedAt: '' })).toBe('unknown');
  });
});
