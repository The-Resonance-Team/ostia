import { describe, expect, test } from 'bun:test';
import type { GoogleCloudInventoryReport } from '@ostia/contracts';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

const report = (overrides: Partial<GoogleCloudInventoryReport>): GoogleCloudInventoryReport => ({
  account: 'apps',
  services: [{ service: 'compute', state: 'ok' }],
  resources: [],
  partial: false,
  warnings: [],
  pages: 1,
  ...overrides,
});

describe('Google Cloud workspace model', () => {
  test('an unavailable or partial inventory is never shown as ready', () => {
    expect(inventoryState(undefined)).toBe('unavailable');
    expect(inventoryState(report({ partial: true }))).toBe('partial');
    expect(inventoryState(report({}))).toBe('empty');
    expect(
      inventoryState(
        report({
          resources: [{ id: 'asset-1', service: 'compute', kind: 'Instance' }],
        }),
      ),
    ).toBe('ready');
  });

  test('the label keeps the page count and the partial warning', () => {
    expect(inventoryLabel(report({ pages: 3 }))).toBe('0 asset(s) in 3 page(s)');
    expect(inventoryLabel(report({ partial: true }))).toMatch(/Partial inventory/u);
    expect(inventoryLabel(undefined)).toBe('Asset inventory unavailable');
  });

  test('metadata keeps every pair and stringifies arrays', () => {
    expect(
      resourceMetadata({
        id: 'asset-1',
        service: 'storage',
        kind: 'Bucket',
        metadata: { Project: 'fixture-project', Enabled: true, Labels: ['a', 'b'] },
      }),
    ).toEqual([
      ['Project', 'fixture-project'],
      ['Enabled', 'true'],
      ['Labels', 'a, b'],
    ]);
  });

  test('the scope names exactly the parent it reads', () => {
    expect(scopeLabel({ projectId: 'fixture-project' })).toBe('project fixture-project');
    expect(scopeLabel({ organizationId: '123456789012' })).toBe('organization 123456789012');
    expect(verificationTone({ state: 'rejected', message: '', checkedAt: '' })).toBe('rejected');
    expect(verificationTone({ state: 'unavailable', message: '', checkedAt: '' })).toBe('unknown');
  });
});
