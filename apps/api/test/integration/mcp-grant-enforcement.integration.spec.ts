import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import type { CapabilityAdapter } from '../../src/providers/capability-adapter';
import { CAPABILITY_ADAPTERS } from '../../src/providers/capability-adapter-registry';
import { useTempDataDir } from '../temp-data-dir';

const BRIDGE = 'test-bridge-token';
const SECOND_ID = '11111111-1111-4111-8111-111111111111';

/**
 * Grant enforcement at the API boundary.
 *
 * The real AppModule and the real MCP controller run; only the upstream
 * Capability adapter is a fake, so an allowed call is observable without a
 * Provider request. Every denied call must be denied before the adapter.
 */
describe('MCP grant enforcement over HTTP', () => {
  let app: INestApplication;
  let temp: ReturnType<typeof useTempDataDir>;
  const inventoryCalls: string[] = [];
  const adapter: CapabilityAdapter = {
    provider: 'cloudflare',
    capability: 'storage',
    inventorySource: 'configuration',
    async inventory(account) {
      inventoryCalls.push(account ?? 'default');
      return { resources: [], headroom: 'unknown' };
    },
  };

  const bridge = { authorization: `Bearer ${BRIDGE}` };

  beforeAll(async () => {
    temp = useTempDataDir();
    mkdirSync(temp.dir, { recursive: true });
    writeFileSync(
      join(temp.dir, 'credentials.json'),
      JSON.stringify({
        cloudflare: {
          default: {
            storage: { cloudflareApiToken: 'fake-token', cloudflareAccountId: 'a'.repeat(32) },
          },
          second: {
            storage: { cloudflareApiToken: 'fake-token-2', cloudflareAccountId: 'b'.repeat(32) },
            __meta: { id: SECOND_ID },
          },
        },
      }),
    );
    process.env.CONTROL_MCP_BRIDGE_TOKEN = BRIDGE;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CAPABILITY_ADAPTERS)
      .useValue([adapter])
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    delete process.env.CONTROL_MCP_BRIDGE_TOKEN;
    temp?.restore();
  });

  async function grant(input: { fullAccounts: boolean; accountIds: string[] }): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/mcp-access/grants')
      .set(bridge)
      .send({
        level: 'read',
        subject: 'integration-tester',
        clientName: 'integration-client',
        clientId: 'integration-client-id',
        services: [
          {
            provider: 'cloudflare',
            capability: 'storage',
            fullAccounts: input.fullAccounts,
            accountIds: input.accountIds,
          },
        ],
      })
      .expect(201);
    return response.body.id as string;
  }

  function invoke(grantId: string, input: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/mcp-access/invoke')
      .set(bridge)
      .send({ grantId, tool: 'inventory', input });
  }

  test('a selected-account grant admits only that account', async () => {
    const id = await grant({ fullAccounts: false, accountIds: ['default'] });
    expect(
      (await request(app.getHttpServer()).get(`/mcp-access/grants/${id}`).set(bridge).expect(200))
        .body,
    ).toEqual({ active: true });

    const allowed = await invoke(id, {
      provider: 'cloudflare',
      capability: 'storage',
      account: 'default',
    }).expect(200);
    expect(allowed.body).toEqual({ resources: [], headroom: 'unknown' });
    expect(inventoryCalls).toEqual(['default']);

    await invoke(id, {
      provider: 'cloudflare',
      capability: 'storage',
      account: 'second',
    }).expect(403);
    await invoke(id, {
      provider: 'cloudflare',
      capability: 'storage',
      account: 'not-an-account',
    }).expect(403);
    await invoke(id, {
      provider: 'cloudflare',
      capability: 'compute',
      account: 'default',
    }).expect(403);
    // Every denial happened before the upstream adapter.
    expect(inventoryCalls).toEqual(['default']);
  });

  test('full accounts includes an account selected after issuance', async () => {
    const id = await grant({ fullAccounts: true, accountIds: [] });
    await invoke(id, {
      provider: 'cloudflare',
      capability: 'storage',
      account: 'second',
    }).expect(200);
    expect(inventoryCalls).toEqual(['default', 'second']);
  });

  test('a revoked grant admits nothing', async () => {
    const id = await grant({ fullAccounts: true, accountIds: [] });
    await request(app.getHttpServer())
      .post(`/mcp-access/authorizations/${id}/revoke`)
      .set(bridge)
      .expect(204);
    await invoke(id, {
      provider: 'cloudflare',
      capability: 'storage',
      account: 'default',
    }).expect(403);
  });

  test('the bridge token is required for grant and invocation', async () => {
    await request(app.getHttpServer()).post('/mcp-access/grants').send({}).expect(401);
    await request(app.getHttpServer())
      .post('/mcp-access/invoke')
      .set({ authorization: 'Bearer wrong' })
      .send({ grantId: 'x', input: {} })
      .expect(401);
  });
});
