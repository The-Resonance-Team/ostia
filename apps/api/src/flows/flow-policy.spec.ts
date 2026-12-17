import { describe, expect, test } from 'bun:test';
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
