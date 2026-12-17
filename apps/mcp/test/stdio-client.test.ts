import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// The stdio distribution is exercised the way an agent starts it: a real MCP
// client over StdioClientTransport, pointed at a stub Control API. The stub
// answers every route the adapter calls, so the test covers the adapter's
// forwarding contract without depending on the API's Wave 6 composition.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const MCP_ENTRY = join(ROOT, 'apps', 'mcp', 'src', 'main.ts');

const providers = [
  { name: 'cloudflare', capabilities: ['notifications', 'storage'], configured: true },
];

const decisions = [
  { id: 2, provider: 'cloudflare', capability: 'notifications', reason: 'pinned', outcome: 'sent' },
  {
    id: 1,
    provider: 'oracle-cloud',
    capability: 'notifications',
    reason: 'highest-headroom',
    outcome: 'sent',
  },
];

type Recorded = { method: string; path: string; body?: unknown };

describe('stdio client', () => {
  let api: ReturnType<typeof Bun.serve>;
  let client: Client;
  const recorded: Recorded[] = [];

  beforeAll(async () => {
    api = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        const body =
          request.method === 'POST' ? await request.json().catch(() => undefined) : undefined;
        recorded.push({ method: request.method, path: url.pathname + url.search, body });
        if (url.pathname === '/providers') return Response.json(providers);
        if (url.pathname === '/network/config')
          return Response.json({ cloudflare: { zone: 'example.com' } });
        if (url.pathname === '/notify')
          return Response.json({
            provider: 'cloudflare',
            capability: 'notifications',
            reason: 'pinned',
            outcome: 'sent',
            delivery: 'delivery-1',
          });
        if (url.pathname === '/act')
          return Response.json({
            provider: 'cloudflare',
            capability: 'search',
            reason: 'pinned',
            outcome: 'sent',
          });
        if (url.pathname === '/provision')
          return Response.json({
            provider: 'cloudflare',
            capability: 'database',
            reason: 'pinned',
            outcome: 'sent',
            resource: { kind: 'd1-database', name: 'stdio-db' },
          });
        if (url.pathname === '/whoami')
          return Response.json({
            provider: 'cloudflare',
            capability: 'storage',
            account: 'default',
            configured: true,
            fields: [{ name: 'apiToken', state: 'set', masked: '••••1234' }],
          });
        if (url.pathname === '/decisions') return Response.json(decisions);
        if (url.pathname === '/analytics') return Response.json({ series: [] });
        return Response.json({ message: `Unknown route ${url.pathname}` }, { status: 404 });
      },
    });

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [MCP_ENTRY],
      env: { ...process.env, CONTROL_API_URL: `http://127.0.0.1:${api.port}` },
      stderr: 'pipe',
    });
    client = new Client({ name: 'ostia-mcp-stdio', version: '0.1.0' });
    await client.connect(transport);
  }, 30_000);

  afterAll(async () => {
    await client?.close();
    api?.stop(true);
  });

  test('lists the control center tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(
      [
        'act',
        'decisions',
        'network_config',
        'notify',
        'provision',
        'providers',
        'quota_analytics',
        'whoami',
      ].toSorted(),
    );
  });

  test('providers reads the Provider inventory', async () => {
    const result = await client.callTool({ name: 'providers', arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual(providers);
  });

  test('network_config reads the network settings', async () => {
    const result = await client.callTool({ name: 'network_config', arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual({ cloudflare: { zone: 'example.com' } });
  });

  test('notify posts the message and pin, and reports the delivery', async () => {
    const result = await client.callTool({
      name: 'notify',
      arguments: { message: 'stdio test', provider: 'cloudflare' },
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain(
      'Notification sent via cloudflare (pinned), delivery delivery-1',
    );
    expect(recorded.at(-1)).toMatchObject({
      method: 'POST',
      path: '/notify',
      body: { message: 'stdio test', provider: 'cloudflare' },
    });
  });

  test('act posts the capability and its input', async () => {
    const result = await client.callTool({
      name: 'act',
      arguments: { capability: 'search', input: { query: 'bun' } },
    });
    expect(result.isError).toBeFalsy();
    expect(recorded.at(-1)).toMatchObject({
      method: 'POST',
      path: '/act',
      body: { capability: 'search', input: { query: 'bun' } },
    });
  });

  test('provision posts the resource request', async () => {
    const result = await client.callTool({
      name: 'provision',
      arguments: {
        capability: 'database',
        kind: 'd1-database',
        name: 'stdio-db',
        action: 'create',
      },
    });
    expect(result.isError).toBeFalsy();
    expect(recorded.at(-1)).toMatchObject({
      method: 'POST',
      path: '/provision',
      body: { capability: 'database', kind: 'd1-database', name: 'stdio-db', action: 'create' },
    });
  });

  test('whoami narrows the query to the selected account', async () => {
    const result = await client.callTool({
      name: 'whoami',
      arguments: { provider: 'cloudflare', capability: 'storage', account: 'default' },
    });
    expect(result.isError).toBeFalsy();
    expect(recorded.at(-1)?.path).toBe(
      '/whoami?provider=cloudflare&capability=storage&account=default',
    );
    expect(textOf(result)).toContain('••••1234');
  });

  test('decisions and quota_analytics read the log and the stored report', async () => {
    expect(
      (await client.callTool({ name: 'decisions', arguments: { limit: 10 } })).isError,
    ).toBeFalsy();
    expect(recorded.at(-1)?.path).toBe('/decisions?limit=10');
    expect((await client.callTool({ name: 'quota_analytics', arguments: {} })).isError).toBeFalsy();
    expect(recorded.at(-1)?.path).toBe('/analytics');
  });
});

/** The text content of a tool result. */
function textOf(result: object): string {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content.map((entry) => entry.text ?? '').join('');
}
