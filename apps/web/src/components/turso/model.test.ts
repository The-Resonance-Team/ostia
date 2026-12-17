import { describe, expect, test } from 'bun:test';
import type { TursoInventoryReport } from '@ostia/contracts';
import { headroomLabel, inventoryState, organizationRows } from './model';

const report = (overrides: Partial<TursoInventoryReport>): TursoInventoryReport => ({
  account: 'apps',
  services: [{ service: 'database', state: 'ok' }],
  organizations: [{ slug: 'xiro', name: 'personal', databases: 2, headroomPercent: 99 }],
  resources: [],
  partial: false,
  warnings: [],
  headroomPercent: 99,
  ...overrides,
});

describe('Turso workspace model', () => {
  test('an unmeasured allowance is never shown as zero or full', () => {
    expect(headroomLabel(null)).toBe('Database allowance unverified');
    expect(headroomLabel(undefined)).toBe('Database allowance unverified');
    expect(headroomLabel(0)).toBe('Database allowance exhausted');
    expect(headroomLabel(10)).toMatch(/low/u);
    expect(headroomLabel(99)).toBe('99% of the database allowance left');
  });

  test('partial and empty are distinct', () => {
    expect(inventoryState(report({ partial: true }))).toBe('partial');
    expect(inventoryState(report({}))).toBe('empty');
    expect(inventoryState(undefined)).toBe('unavailable');
  });

  test('organization rows keep an unknown headroom visible', () => {
    expect(
      organizationRows(
        report({
          organizations: [{ slug: 'hub', name: 'team', databases: 1, headroomPercent: null }],
        }),
      ),
    ).toMatchObject([{ slug: 'hub', headroomPercent: null }]);
  });
});
