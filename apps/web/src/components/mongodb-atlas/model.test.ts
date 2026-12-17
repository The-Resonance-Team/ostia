import { describe, expect, test } from 'bun:test';
import type { AtlasInventoryReport } from '@ostia/contracts';
import { inventoryLabel, inventoryState, unavailableProjects } from './model';

const report = (overrides: Partial<AtlasInventoryReport>): AtlasInventoryReport => ({
  account: 'apps',
  services: [{ service: 'database', state: 'ok' }],
  projects: [{ id: 'p1', name: 'app', clusters: 1, state: 'ok' }],
  resources: [],
  partial: false,
  warnings: [],
  pages: 1,
  ...overrides,
});

describe('MongoDB Atlas workspace model', () => {
  test('a partial project list is never shown as ready', () => {
    const partial = report({
      partial: true,
      projects: [
        { id: 'p1', name: 'app', clusters: 1, state: 'ok' },
        { id: 'p2', name: 'team', clusters: 0, state: 'unavailable', message: 'denied' },
      ],
    });
    expect(inventoryState(partial)).toBe('partial');
    expect(unavailableProjects(partial).map(({ id }) => id)).toEqual(['p2']);
    expect(inventoryLabel(partial)).toMatch(/Partial/u);
  });

  test('empty and unavailable are distinct', () => {
    expect(inventoryState(report({}))).toBe('empty');
    expect(inventoryState(undefined)).toBe('unavailable');
    expect(
      inventoryLabel(
        report({ resources: [{ id: 'c1', service: 'database', kind: 'atlas-cluster' }] }),
      ),
    ).toBe('1 cluster(s) in 1 project(s)');
  });
});
