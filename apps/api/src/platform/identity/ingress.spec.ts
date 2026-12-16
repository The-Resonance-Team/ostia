import { describe, expect, test } from 'bun:test';
import type { PrincipalStore } from './principal-store';
import type { SessionStore } from './session-store';
import { Ingress, UnknownWorkspaceHostError } from './ingress';
import type { WorkspaceStore } from '../workspaces/workspace-store';

/** Records the order of store calls so a test can prove what did not run. */
function fakes(options: { workspace?: { workspaceId: string; slug: string } } = {}) {
  const calls: string[] = [];
  const workspaces = {
    resolveHost: async (host: string) => {
      calls.push(`resolveHost:${host}`);
      return options.workspace;
    },
    membership: async () => {
      calls.push('membership');
      return { role: 'owner' as const };
    },
  } as unknown as WorkspaceStore;
  const sessions = {
    findSession: async () => {
      calls.push('findSession');
      return undefined;
    },
  } as unknown as SessionStore;
  const principals = {
    findGatewayKey: async () => {
      calls.push('findGatewayKey');
      return undefined;
    },
    findMcpGrant: async () => {
      calls.push('findMcpGrant');
      return undefined;
    },
  } as unknown as PrincipalStore;
  return { calls, ingress: new Ingress(workspaces, sessions, principals, 'ostia.test', false) };
}

describe('ingress order', () => {
  test('a foreign host is never resolved', async () => {
    const { calls, ingress } = fakes();
    expect(await ingress.resolve({ headers: { host: 'evil.example' } })).toEqual({
      kind: 'untrusted',
      host: 'evil.example',
    });
    expect(calls).toEqual([]);
  });

  test('an unknown tenant host stops before session or key lookup', async () => {
    const { calls, ingress } = fakes();
    await expect(
      ingress.resolve({ headers: { host: 'nope.ostia.test', cookie: 'ostia_session=abc' } }),
    ).rejects.toThrow(UnknownWorkspaceHostError);
    expect(calls).toEqual(['resolveHost:nope.ostia.test']);
  });

  test('a known tenant host resolves the Workspace first', async () => {
    const { calls, ingress } = fakes({
      workspace: { workspaceId: '11111111-1111-4111-8111-111111111111', slug: 'alpha' },
    });
    const resolved = await ingress.resolve({
      headers: { host: 'alpha.ostia.test', cookie: 'ostia_session=abc' },
    });
    expect(resolved.kind).toBe('tenant');
    expect(calls).toEqual(['resolveHost:alpha.ostia.test', 'findSession']);
  });

  test('X-Forwarded-Host is ignored unless the proxy is trusted', async () => {
    const untrusted = fakes();
    expect(
      (
        await untrusted.ingress.resolve({
          headers: { host: 'ostia.test', 'x-forwarded-host': 'alpha.ostia.test' },
        })
      ).kind,
    ).toBe('apex');
    const trusted = new Ingress(
      {
        resolveHost: async () => ({
          workspaceId: '11111111-1111-4111-8111-111111111111',
          slug: 'alpha',
        }),
        membership: async () => ({ role: 'owner' as const }),
      } as unknown as WorkspaceStore,
      { findSession: async () => undefined } as unknown as SessionStore,
      {} as PrincipalStore,
      'ostia.test',
      true,
    );
    expect(
      (
        await trusted.resolve({
          headers: { host: 'internal:3000', 'x-forwarded-host': 'alpha.ostia.test' },
        })
      ).kind,
    ).toBe('tenant');
  });
});
