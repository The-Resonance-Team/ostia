import { describe, expect, test } from 'bun:test';
import { actPermission } from './mcp-policy';

describe('MCP act permissions', () => {
  test.each([
    ['firecrawl', 'search', {}, 'read'],
    ['context7', 'ai', {}, 'read'],
    ['cloudflare', 'ai', {}, 'write'],
    ['cloudflare', 'notifications', {}, 'write'],
    ['oracle-cloud', 'notifications', {}, 'write'],
    ['resend', 'notifications', {}, 'write'],
    ['cloudflare', 'cache', { action: 'get' }, 'read'],
    ['cloudflare', 'cache', { action: 'put' }, 'write'],
    ['cloudflare', 'cache', { action: 'delete' }, 'delete'],
    ['cloudflare', 'cache', {}, 'write'],
    ['upstash', 'cache', { action: 'get' }, 'read'],
    ['upstash', 'cache', { action: 'set' }, 'write'],
    ['upstash', 'cache', { action: 'delete' }, 'delete'],
  ] as const)('%s:%s %o needs %s', (provider, capability, input, permission) => {
    expect(actPermission(provider, capability, input)).toBe(permission);
  });

  test.each([
    ['upstash', 'cache', {}],
    ['cloudflare', 'cache', { action: 'flush' }],
    ['cloudflare', 'storage', {}],
    ['vercel', 'compute', { action: 'get' }],
  ] as const)('%s:%s %o has no MCP act permission', (provider, capability, input) => {
    expect(actPermission(provider, capability, input)).toBeUndefined();
  });
});
