import { describe, expect, test } from 'bun:test';
import type { AzureInventoryReport } from '@ostia/contracts';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

const report = (overrides: Partial<AzureInventoryReport>): AzureInventoryReport => ({
  account: 'apps',
  services: [{ service: 'compute', state: 'ok' }],
  resources: [],
  partial: false,
  warnings: [],
  pages: 1,
  ...overrides,
});

describe('Azure workspace model', () => {
  test('an unavailable or partial inventory is never shown as ready', () => {
    expect(inventoryState(undefined)).toBe('unavailable');
    expect(inventoryState(report({ partial: true }))).toBe('partial');
    expect(inventoryState(report({}))).toBe('empty');
    expect(
      inventoryState(
        report({
          resources: [{ id: '/subscriptions/s/x', service: 'compute', kind: 'sites' }],
        }),
      ),
    ).toBe('ready');
  });

  test('the label keeps the page count and the partial warning', () => {
    expect(inventoryLabel(report({ pages: 2 }))).toBe('0 resource(s) in 2 page(s)');
    expect(inventoryLabel(report({ partial: true }))).toMatch(/Partial inventory/u);
    expect(inventoryLabel(undefined)).toBe('Resource inventory unavailable');
  });

  test('metadata keeps every pair and stringifies arrays', () => {
    expect(
      resourceMetadata({
        id: '/subscriptions/s/x',
        service: 'ai',
        kind: 'accounts',
        metadata: { Location: 'eastus', Capacity: 1, 'Tag names': ['a', 'b'] },
      }),
    ).toEqual([
      ['Location', 'eastus'],
      ['Capacity', '1'],
      ['Tag names', 'a, b'],
    ]);
  });

  test('the scope names the tenant and subscription', () => {
    expect(scopeLabel({ tenantId: 'tenant', subscriptionId: 'subscription' })).toBe(
      'tenant tenant · subscription subscription',
    );
    expect(verificationTone({ state: 'verified', message: '', checkedAt: '' })).toBe('ok');
    expect(verificationTone({ state: 'unavailable', message: '', checkedAt: '' })).toBe('unknown');
  });
});
