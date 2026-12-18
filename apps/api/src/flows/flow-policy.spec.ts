import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { loadFlowConfig } from './flow-config';
import { FlowPolicy, MCP_FLOW } from './flow-policy';

describe('the MCP OAuth Flow', () => {
  const policy = new FlowPolicy();

  test('is enabled by the deployed policy', () => {
    expect(policy.status(MCP_FLOW)).toMatchObject({ status: 'enabled' });
    expect(() => policy.requireEnabled(MCP_FLOW)).not.toThrow();
  });

  test('Read, Write and Full map to their operation permissions', () => {
    // The catalog is the source of truth: read -> [read], write -> [write],
    // full -> [read, write, delete].
    const matrix = {
      read: { read: true, write: false, delete: false },
      write: { read: false, write: true, delete: false },
      full: { read: true, write: true, delete: true },
    } as const;
    for (const [level, permissions] of Object.entries(matrix)) {
      for (const [permission, permitted] of Object.entries(permissions)) {
        expect(policy.permitsMcp(level as keyof typeof matrix, permission)).toBe(permitted);
      }
    }
  });

  test('an unknown permission is never permitted', () => {
    for (const level of ['read', 'write', 'full'] as const) {
      expect(policy.permitsMcp(level, 'provision')).toBe(false);
      expect(policy.permitsMcp(level, '')).toBe(false);
    }
  });
});

describe('Flow policy states', () => {
  const root = new URL('../../../../', import.meta.url);
  const catalog = readFileSync(new URL('config/access-flows/catalog.yaml', root), 'utf8');
  const policies = readFileSync(new URL('config/access-flows/policies.yaml', root), 'utf8');

  test('a disabled Flow keeps its reason and blocks issue and dispatch', () => {
    const paused = policies.replace(
      '  cloudflare.r2.single-native:\n    status: enabled',
      '  cloudflare.r2.single-native:\n    status: disabled\n    reason: paused for maintenance',
    );
    const policy = new FlowPolicy(loadFlowConfig(catalog, paused));
    expect(policy.status('cloudflare.r2.single-native')).toEqual({
      status: 'disabled',
      reason: 'paused for maintenance',
    });
    expect(() => policy.requireEnabled('cloudflare.r2.single-native')).toThrow(
      'paused for maintenance',
    );
  });

  test('a retired Flow is reported as retired and stays blocked', () => {
    const config = loadFlowConfig(catalog, policies);
    config.policies.retired['cloudflare.workers.single-control'] = { reason: 'superseded' };
    const policy = new FlowPolicy(config);
    expect(policy.status('cloudflare.workers.single-control')).toEqual({
      status: 'retired',
      reason: 'superseded',
    });
    expect(() => policy.requireEnabled('cloudflare.workers.single-control')).toThrow('superseded');
  });

  test('one issuance path can be disabled while its Flow stays enabled', () => {
    const policy = new FlowPolicy();
    expect(() =>
      policy.requireEnabled('cloudflare.r2.single-native', 'existing-bucket'),
    ).not.toThrow();
    expect(() => policy.requireEnabled('cloudflare.r2.single-native', 'new-bucket')).toThrow(
      'measured R2 allowance',
    );
  });

  test('an unknown Flow is disabled, never silently enabled', () => {
    const policy = new FlowPolicy();
    expect(policy.status('not.a.flow')).toEqual({
      status: 'disabled',
      reason: 'This Flow is no longer available.',
    });
    expect(() => policy.requireEnabled('not.a.flow')).toThrow('This Flow is no longer available.');
  });
});
