import { describe, expect, test } from 'bun:test';
import type { SentryInventoryReport } from '@ostia/contracts';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

const report = (overrides: Partial<SentryInventoryReport>): SentryInventoryReport => ({
  account: 'apps',
  services: [{ service: 'projects', state: 'ok' }],
  resources: [],
  partial: false,
  warnings: [],
  pages: 1,
  ...overrides,
});

describe('Sentry workspace model', () => {
  test('an unavailable or partial inventory is never shown as ready', () => {
    expect(inventoryState(undefined)).toBe('unavailable');
    expect(inventoryState(report({ partial: true }))).toBe('partial');
    expect(inventoryState(report({}))).toBe('empty');
    expect(
      inventoryState(
        report({ resources: [{ id: '1', service: 'projects', kind: 'sentry-project' }] }),
      ),
    ).toBe('ready');
  });

  test('the label keeps the page count and the partial warning', () => {
    expect(inventoryLabel(report({ pages: 4 }))).toBe('0 resource(s) in 4 page(s)');
    expect(inventoryLabel(report({ partial: true }))).toMatch(/Partial inventory/u);
    expect(inventoryLabel(undefined)).toBe('Resource inventory unavailable');
  });

  test('metadata keeps every pair and stringifies arrays', () => {
    expect(
      resourceMetadata({
        id: '1',
        service: 'projects',
        kind: 'sentry-project',
        metadata: { Platform: 'javascript', Status: 'active', Tags: ['a', 'b'] },
      }),
    ).toEqual([
      ['Platform', 'javascript'],
      ['Status', 'active'],
      ['Tags', 'a, b'],
    ]);
  });

  test('the scope and the verification tone are explicit', () => {
    expect(scopeLabel({})).toBe('all visible organizations');
    expect(scopeLabel({ organization: 'my-org' })).toBe('organization my-org');
    expect(verificationTone(undefined)).toBe('unknown');
    expect(verificationTone({ state: 'verified', message: '', checkedAt: '' })).toBe('ok');
    expect(verificationTone({ state: 'rejected', message: '', checkedAt: '' })).toBe('rejected');
    expect(verificationTone({ state: 'unavailable', message: '', checkedAt: '' })).toBe('unknown');
  });
});
