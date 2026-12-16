import { describe, expect, test } from 'bun:test';
import type { CloudflareInventoryResponse, CloudflareProductCatalog } from '@ostia/contracts';
import {
  inventoryCounts,
  mergeProductPage,
  productInventory,
  productLabel,
  productSummary,
  r2PathState,
} from './products-model';

const report = (): CloudflareInventoryResponse => ({
  account: 'default',
  accountId: 'a'.repeat(32),
  partial: false,
  products: [
    {
      product: 'r2',
      state: 'ok',
      resources: [{ id: 'bucket-a', product: 'r2', kind: 'r2-bucket' }],
      next: 'c:next',
    },
    { product: 'd1', state: 'ok', resources: [] },
    { product: 'kv', state: 'failed', resources: [], error: 'KV read was denied' },
  ],
});

const catalog = (): CloudflareProductCatalog => ({
  configured: true,
  accountCount: 1,
  products: [
    {
      id: 'r2',
      label: 'R2',
      capability: 'storage',
      kinds: ['r2-bucket'],
      paging: 'cursor',
      actions: ['policy', 'issue-key', 'revoke-key'],
    },
  ],
  r2: {
    paths: {
      'existing-bucket': { status: 'enabled' },
      'new-bucket': {
        status: 'disabled',
        reason: 'This provisioning path needs measured R2 allowance.',
      },
    },
  },
});

describe('Cloudflare products model', () => {
  test('labels every product', () => {
    expect(productLabel('kv')).toBe('Workers KV');
    expect(productLabel('workers-ai')).toBe('Workers AI');
  });

  test('counts products by state and their resources', () => {
    expect(inventoryCounts(report())).toEqual({
      products: 3,
      ok: 2,
      failed: 1,
      disabled: 0,
      resources: 1,
    });
    expect(inventoryCounts(undefined).products).toBe(0);
  });

  test('finds one product without touching the others', () => {
    expect(productInventory(report(), 'kv')?.error).toBe('KV read was denied');
    expect(productInventory(report(), 'queues')).toBeUndefined();
  });

  test('appends a page to its own product and keeps the rest', () => {
    const merged = mergeProductPage(report(), {
      product: 'r2',
      state: 'ok',
      resources: [{ id: 'bucket-b', product: 'r2', kind: 'r2-bucket' }],
    });
    expect(
      merged.products.find(({ product }) => product === 'r2')?.resources.map(({ id }) => id),
    ).toEqual(['bucket-a', 'bucket-b']);
    expect(merged.products.find(({ product }) => product === 'd1')?.resources).toEqual([]);
    expect(merged.partial).toBe(true);
  });

  test('a missing path or catalog answer is disabled, never enabled', () => {
    expect(r2PathState(catalog(), 'existing-bucket').status).toBe('enabled');
    expect(r2PathState(catalog(), 'new-bucket')).toEqual({
      status: 'disabled',
      reason: 'This provisioning path needs measured R2 allowance.',
    });
    expect(r2PathState(undefined, 'existing-bucket').status).toBe('disabled');
    expect(productSummary(catalog(), 'r2')?.paging).toBe('cursor');
  });
});
