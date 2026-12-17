import { describe, expect, test } from 'bun:test';
import type { SupabaseInventoryReport } from '@ostia/contracts';
import {
  bucketActionSupported,
  inventoryLabel,
  inventoryState,
  unavailableServices,
} from './model';

const report = (overrides: Partial<SupabaseInventoryReport>): SupabaseInventoryReport => ({
  account: 'apps',
  services: [
    { service: 'database', state: 'ok' },
    { service: 'storage', state: 'ok' },
    { service: 'compute', state: 'ok' },
  ],
  resources: [],
  partial: false,
  warnings: [],
  ...overrides,
});

describe('Supabase workspace model', () => {
  test('a partial inventory keeps its state and names the failed service', () => {
    const partial = report({
      partial: true,
      services: [
        { service: 'database', state: 'ok' },
        { service: 'storage', state: 'ok' },
        { service: 'compute', state: 'unavailable', message: 'denied' },
      ],
    });
    expect(inventoryState(partial)).toBe('partial');
    expect(unavailableServices(partial).map(({ service }) => service)).toEqual(['compute']);
    expect(inventoryLabel(partial)).toMatch(/Partial/u);
  });

  test('empty is a real answer, unavailable is not', () => {
    expect(inventoryState(report({}))).toBe('empty');
    expect(inventoryState(undefined)).toBe('unavailable');
  });

  test('only bucket provisioning is a supported action', () => {
    expect(bucketActionSupported('create-bucket')).toBe(true);
    expect(bucketActionSupported('delete-bucket')).toBe(true);
    expect(bucketActionSupported('read-object')).toBe(false);
    expect(bucketActionSupported('invoke-function')).toBe(false);
  });
});
