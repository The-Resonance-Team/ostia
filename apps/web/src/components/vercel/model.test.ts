import { describe, expect, test } from 'bun:test';
import type { VercelInventoryReport } from '@ostia/contracts';
import {
  inventoryLabel,
  inventoryState,
  resourceMetadata,
  scopeLabel,
  verificationTone,
} from './model';

const report = (overrides: Partial<VercelInventoryReport>): VercelInventoryReport => ({
  account: 'apps',
  services: [{ service: 'deployments', state: 'ok' }],
  resources: [],
  partial: false,
  warnings: [],
  pages: 1,
  ...overrides,
});

describe('Vercel workspace model', () => {
  test('an unavailable or partial inventory is never shown as ready', () => {
    expect(inventoryState(undefined)).toBe('unavailable');
    expect(inventoryState(report({ partial: true }))).toBe('partial');
    expect(inventoryState(report({}))).toBe('empty');
    expect(
      inventoryState(
        report({ resources: [{ id: 'dpl_1', service: 'deployments', kind: 'vercel-deployment' }] }),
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
        id: 'dpl_1',
        service: 'deployments',
        kind: 'vercel-deployment',
        metadata: { Status: 'READY', Created: 1700000000000, Tags: ['a', 'b'] },
      }),
    ).toEqual([
      ['Status', 'READY'],
      ['Created', '1700000000000'],
      ['Tags', 'a, b'],
    ]);
  });

  test('the scope and the verification tone are explicit', () => {
    expect(scopeLabel({})).toBe('token scope');
    expect(scopeLabel({ teamId: 'team_a', projectId: 'prj_b' })).toBe(
      'team team_a · project prj_b',
    );
    expect(verificationTone(undefined)).toBe('unknown');
    expect(verificationTone({ state: 'verified', message: '', checkedAt: '' })).toBe('ok');
    expect(verificationTone({ state: 'rejected', message: '', checkedAt: '' })).toBe('rejected');
    expect(verificationTone({ state: 'unavailable', message: '', checkedAt: '' })).toBe('unknown');
  });
});
