import { describe, expect, test } from 'bun:test';
import type { AwsInventoryReport } from '@ostia/contracts';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

const report = (overrides: Partial<AwsInventoryReport>): AwsInventoryReport => ({
  account: 'apps',
  services: [{ service: 'compute', state: 'ok' }],
  resources: [],
  partial: false,
  warnings: [],
  pages: 1,
  ...overrides,
});

describe('AWS workspace model', () => {
  test('an unavailable or partial inventory is never shown as ready', () => {
    expect(inventoryState(undefined)).toBe('unavailable');
    expect(inventoryState(report({ partial: true }))).toBe('partial');
    expect(inventoryState(report({}))).toBe('empty');
    expect(
      inventoryState(
        report({ resources: [{ id: 'i-1', service: 'compute', kind: 'ec2-instance' }] }),
      ),
    ).toBe('ready');
  });

  test('the label keeps the page count and the partial warning', () => {
    expect(inventoryLabel(report({ pages: 3 }))).toBe('0 resource(s) in 3 page(s)');
    expect(inventoryLabel(report({ partial: true }))).toMatch(/Partial inventory/u);
    expect(inventoryLabel(undefined)).toBe('Resource inventory unavailable');
  });

  test('metadata keeps every pair and stringifies arrays', () => {
    expect(
      resourceMetadata({
        id: 'i-1',
        service: 'compute',
        kind: 'ec2-instance',
        metadata: { Region: 'us-east-1', Capacity: 8, Tags: ['a', 'b'] },
      }),
    ).toEqual([
      ['Region', 'us-east-1'],
      ['Capacity', '8'],
      ['Tags', 'a, b'],
    ]);
  });

  test('the scope and the verification tone are explicit', () => {
    expect(scopeLabel({ region: 'ap-southeast-1' })).toBe('region ap-southeast-1');
    expect(verificationTone(undefined)).toBe('unknown');
    expect(verificationTone({ state: 'verified', message: '', checkedAt: '' })).toBe('ok');
    expect(verificationTone({ state: 'rejected', message: '', checkedAt: '' })).toBe('rejected');
    expect(verificationTone({ state: 'unavailable', message: '', checkedAt: '' })).toBe('unknown');
  });
});
