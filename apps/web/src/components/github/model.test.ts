import { describe, expect, test } from 'bun:test';
import type { GithubInventoryReport } from '@ostia/contracts';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

const report = (overrides: Partial<GithubInventoryReport>): GithubInventoryReport => ({
  account: 'apps',
  services: [{ service: 'actions', state: 'ok' }],
  resources: [],
  partial: false,
  warnings: [],
  pages: 1,
  ...overrides,
});

describe('GitHub workspace model', () => {
  test('an unavailable or partial inventory is never shown as ready', () => {
    expect(inventoryState(undefined)).toBe('unavailable');
    expect(inventoryState(report({ partial: true }))).toBe('partial');
    expect(inventoryState(report({}))).toBe('empty');
    expect(
      inventoryState(
        report({
          resources: [{ id: 'octo-org/control:1', service: 'actions', kind: 'github-workflow' }],
        }),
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
        id: 'octo-org/control:1',
        service: 'actions',
        kind: 'github-workflow',
        metadata: { Repository: 'octo-org/control', Status: 'active', Labels: ['a', 'b'] },
      }),
    ).toEqual([
      ['Repository', 'octo-org/control'],
      ['Status', 'active'],
      ['Labels', 'a, b'],
    ]);
  });

  test('the scope and the verification tone are explicit', () => {
    expect(scopeLabel({})).toBe('token scope');
    expect(scopeLabel({ organization: 'octo-org', repository: 'octo-org/control' })).toBe(
      'organization octo-org · repository octo-org/control',
    );
    expect(verificationTone(undefined)).toBe('unknown');
    expect(verificationTone({ state: 'verified', message: '', checkedAt: '' })).toBe('ok');
    expect(verificationTone({ state: 'rejected', message: '', checkedAt: '' })).toBe('rejected');
    expect(verificationTone({ state: 'unavailable', message: '', checkedAt: '' })).toBe('unknown');
  });
});
