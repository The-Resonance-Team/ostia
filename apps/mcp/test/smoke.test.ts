import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// The API is booted from source in a child process on a spare port and the MCP
// server runs over stdio exactly as an agent would start it. This smoke test
// covers the MCP adapter: that it lists its tools, forwards each call to the
// API, and surfaces the API's answers and errors. It holds no real Provider
// credentials, so a send is recorded as a failed decision rather than sent.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const API_DIR = join(ROOT, 'control', 'api');
const MCP_ENTRY = join(ROOT, 'control', 'mcp', 'src', 'main.ts');

// Credentials the child API must not inherit from the developer's shell:
// every Provider Credential is read from the environment variable named after
// its field (see control/api/src/credentials/credential-store.ts), so a real
// key in the shell would make an "unconfigured" call reach the Provider.
const CREDENTIAL_ENV = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_EMAIL_ENDPOINT',
  'CLOUDFLARE_FROM',
  'CLOUDFLARE_TO',
  'ORACLE_OCID',
  'ORACLE_USER_OCID',
  'ORACLE_FINGERPRINT',
  'ORACLE_PRIVATE_KEY',
  'ORACLE_REGION',
  'ORACLE_ONS_TOPIC_ID',
  'VERCEL_TOKEN',
  'FIRECRAWL_API_KEY',
  'CONTEXT7_API_KEY',
  'NEON_API_KEY',
  'SUPABASE_ACCESS_TOKEN',
  'SUPABASE_PROJECT_REF',
  'TURSO_API_TOKEN',
  'UPSTASH_EMAIL',
  'UPSTASH_API_KEY',
  'RESEND_API_KEY',
  'RESEND_FROM',
  'RESEND_TO',
  'RESEND_SUBJECT',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_REGION',
  'GOOGLE_CLOUD_PROJECT_ID',
  'GOOGLE_CLOUD_SERVICE_ACCOUNT_KEY',
  'AZURE_TENANT_ID',
  'AZURE_CLIENT_ID',
  'AZURE_CLIENT_SECRET',
  'AZURE_SUBSCRIPTION_ID',
  'GITHUB_TOKEN',
  'GRAFANA_CLOUD_API_TOKEN',
  'GRAFANA_CLOUD_STACK_ID',
  'MONGODB_ATLAS_PUBLIC_KEY',
  'MONGODB_ATLAS_PRIVATE_KEY',
  'SENTRY_AUTH_TOKEN',
  'CONTROL_CREDENTIALS_FILE',
];

/** A free port: bind port 0, read what the OS assigned, close it again. */
function freePort(): number {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => new Response(),
  });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error('Bun.serve did not report a port');
  return port;
}

async function waitForHealth(url: string, child: ReturnType<typeof Bun.spawn>): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`control API exited early with code ${child.exitCode}`);
    }
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(100);
  }
  throw new Error(`control API did not answer GET /health on ${url}`);
}

describe('control MCP smoke test', () => {
  let api: ReturnType<typeof Bun.spawn>;
  let client: Client;
  let dataDir: string;
  let apiUrl: string;

  beforeAll(async () => {
    const port = freePort();
    apiUrl = `http://127.0.0.1:${port}`;
    dataDir = mkdtempSync(join(tmpdir(), 'control-mcp-smoke-'));

    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) {
      if (value !== undefined) env[name] = value;
    }
    for (const name of CREDENTIAL_ENV) delete env[name];

    api = Bun.spawn(['bun', 'src/main.ts'], {
      cwd: API_DIR,
      env: {
        ...env,
        PORT: String(port),
        CONTROL_API_URL: apiUrl,
        CONTROL_DATA_DIR: dataDir,
        CONTROL_CREDENTIALS_FILE: join(dataDir, 'credentials.json'),
        CONTROL_NETWORK: JSON.stringify({
          cloudflare: { zone: 'example.com' },
        }),
        PROXY_STATUS_URL: `${apiUrl}/proxy/status`,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    await waitForHealth(apiUrl, api);

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [MCP_ENTRY],
      env: { ...process.env, CONTROL_API_URL: apiUrl },
      stderr: 'pipe',
    });
    client = new Client({ name: 'control-mcp-smoke', version: '0.1.0' });
    await client.connect(transport);
  }, 30_000);

  afterAll(async () => {
    await client?.close();
    api?.kill();
    await api?.exited;
    rmSync(dataDir, { recursive: true, force: true });
  });

  test('lists the control center tools', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name).toSorted();
    expect(names).toEqual(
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

  test('analytics returns the stored data shape within the selected scope', async () => {
    const result = await client.callTool({
      name: 'quota_analytics',
      arguments: {
        provider: 'cloudflare',
        capability: 'storage',
        account: 'default',
      },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      series: [
        {
          scope: {
            provider: 'cloudflare',
            capability: 'storage',
            account: 'default',
            unknown: true,
          },
          samples: [],
        },
      ],
    });
  });

  test('providers lists the Provider inventory', async () => {
    const result = await client.callTool({ name: 'providers', arguments: {} });
    expect(result.isError).toBeFalsy();
    const providers: { name: string; capabilities: string[]; configured: boolean }[] = JSON.parse(
      textOf(result),
    );
    // The inventory lists the Provider catalog, not a fixed few; assert the
    // providers the other tests rely on are there without pinning every name.
    expect(providers.map((provider) => provider.name)).toEqual(
      expect.arrayContaining(['cloudflare', 'oracle-cloud', 'vercel']),
    );
    for (const provider of providers) {
      expect(Object.keys(provider).toSorted()).toEqual(['capabilities', 'configured', 'name']);
    }
  });

  test('whoami reports an account masked, without secrets', async () => {
    const result = await client.callTool({
      name: 'whoami',
      arguments: { provider: 'cloudflare', capability: 'notifications' },
    });
    expect(result.isError).toBeFalsy();
    const who = JSON.parse(textOf(result));
    expect(who).toMatchObject({
      provider: 'cloudflare',
      capability: 'notifications',
      account: 'default',
      configured: false,
    });
    expect(JSON.stringify(who)).not.toMatch(/ApiToken"?: ?"[^*•…]/);
  });

  test('network_config returns the network settings', async () => {
    const result = await client.callTool({
      name: 'network_config',
      arguments: {},
    });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual({
      cloudflare: { zone: 'example.com' },
    });
  });

  test('notify forwards a pinned request and returns the recorded decision', async () => {
    const result = await client.callTool({
      name: 'notify',
      arguments: { message: 'smoke test', provider: 'cloudflare' },
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('via cloudflare (pinned)');
    expect(textOf(result)).toContain('"capability": "notifications"');
  });

  test('a notify error comes back as a tool error, not a crash', async () => {
    const result = await client.callTool({
      name: 'notify',
      arguments: { message: 'smoke test', provider: 'nope' },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('400');
  });

  test('act with no measured allowance records a failed decision', async () => {
    const result = await client.callTool({
      name: 'act',
      arguments: { capability: 'search', input: { query: 'smoke test' } },
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toMatch(/^Act (sent|failed) via /);
    const decision = JSON.parse(textOf(result).split('\n').slice(1).join('\n'));
    expect(decision).toMatchObject({
      capability: 'search',
      outcome: 'failed',
    });
    expect(decision.detail).toContain('quota headroom');
  });

  test('provision create with no measured allowance records a failed decision', async () => {
    const result = await client.callTool({
      name: 'provision',
      arguments: {
        capability: 'database',
        kind: 'd1-database',
        name: 'smoke-test-db',
        action: 'create',
      },
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toMatch(/^Provision (sent|failed) via /);
    const decision = JSON.parse(textOf(result).split('\n').slice(1).join('\n'));
    expect(decision).toMatchObject({
      capability: 'database',
      outcome: 'failed',
    });
    expect(decision.detail).toContain('quota headroom');
  });

  test('an act for an invalid capability comes back as a tool error', async () => {
    const result = await client.callTool({
      name: 'act',
      arguments: { capability: 'telepathy', input: {} },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('400');
    expect(textOf(result)).toContain('capability must be one of');
  });

  test('a provision with an invalid action is rejected by the input schema', async () => {
    const result = await client.callTool({
      name: 'provision',
      arguments: {
        capability: 'database',
        kind: 'd1-database',
        name: 'smoke-test-db',
        action: 'explode',
      },
    });
    expect(result.isError).toBe(true);
  });

  test('decisions returns the log newest first', async () => {
    const result = await client.callTool({
      name: 'decisions',
      arguments: { limit: 10 },
    });
    expect(result.isError).toBeFalsy();
    const decisions: { id: number; provider: string; reason: string; createdAt: string }[] =
      JSON.parse(textOf(result));
    expect(decisions.length).toBeGreaterThan(0);
    // Newest first: ids strictly descend.
    const ids = decisions.map((decision) => decision.id);
    expect(ids).toEqual(ids.toSorted((a, b) => b - a));
    // The pinned notify above is in the log, whatever ran after it.
    expect(decisions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provider: 'cloudflare', reason: 'pinned' }),
      ]),
    );
    expect(decisions[0].createdAt).toBeString();
  });
});

/** The text content of a tool result. */
function textOf(result: object): string {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content.map((entry) => entry.text ?? '').join('');
}
