import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { Context7AiAdapter } from './context7-ai.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const CONTEXT7_OK = { context7ApiKey: 'fake-context7-key' };

const TEAMSPACES = {
  teamspaces: [
    {
      id: '5f0c7a52-1c1a-4b3b-9c2e-0d9f4f6a7b81',
      name: 'Xiro',
      isPersonal: false,
      role: 'owner',
      ownerPlan: 'free',
      billingModel: 'seat',
      billingSource: 'context7',
      docs7ProEnabled: false,
      createdAt: '2025-06-01T10:00:00Z',
    },
    {
      id: '9a1d2b43-2d2b-5c4c-0d3f-1e0a5a7b8c92',
      name: 'Personal',
      isPersonal: true,
      role: 'owner',
      ownerPlan: 'free',
      billingModel: 'seat',
      billingSource: 'context7',
      docs7ProEnabled: false,
      createdAt: '2025-04-01T10:00:00Z',
    },
  ],
};

const USAGE = {
  plan: 'free',
  usageResetsAt: '2026-11-01T00:00:00.000Z',
  member: { requests: 412, includedInPlan: 1000 },
  teamspace: { extraRequests: 0, extraCostUsd: 0, spendingLimitUsd: null, daily: [] },
};

describe('Context7AiAdapter', () => {
  test('lists the teamspaces with a Bearer token and reads the usage headroom', async () => {
    const requests: { url: string; authorization: string | null }[] = [];
    const adapter = new Context7AiAdapter({
      credentials: credentials(CONTEXT7_OK),
      fetch: async (input, init) => {
        const url = String(input);
        requests.push({ url, authorization: new Headers(init?.headers).get('authorization') });
        return url.endsWith('/v2/teamspaces') ? json(TEAMSPACES) : json(USAGE);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '5f0c7a52-1c1a-4b3b-9c2e-0d9f4f6a7b81', kind: 'context7-account', name: 'Xiro' },
        {
          id: '9a1d2b43-2d2b-5c4c-0d3f-1e0a5a7b8c92',
          kind: 'context7-account',
          name: 'Personal',
        },
      ],
      // 412 of 1000 requests used.
      headroom: 58,
    });
    expect(requests).toEqual([
      {
        url: 'https://context7.com/api/v2/teamspaces',
        authorization: 'Bearer fake-context7-key',
      },
      { url: 'https://context7.com/api/v2/usage', authorization: 'Bearer fake-context7-key' },
    ]);
    expect(adapter.provider).toBe('context7');
    expect(adapter.capability).toBe('ai');
  });

  test('an unavailable usage endpoint leaves headroom unknown, not a fake number', async () => {
    const adapter = new Context7AiAdapter({
      credentials: credentials(CONTEXT7_OK),
      fetch: async (input) =>
        String(input).endsWith('/v2/teamspaces') ? json(TEAMSPACES) : json({}, 429),
    });

    const report = await adapter.inventory();
    expect(report.headroom).toBe('unknown');
    expect(report.resources).toHaveLength(2);
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new Context7AiAdapter({
      credentials: credentials({}),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /context7 is not configured for "ai": missing context7ApiKey/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new Context7AiAdapter({
      credentials: credentials(CONTEXT7_OK),
      fetch: async () =>
        json(
          { error: 'unauthorized', message: 'Invalid API key. Please check your API key.' },
          401,
        ),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Context7 teamspace list failed with 401 .*: unauthorized/,
    );
  });
});
