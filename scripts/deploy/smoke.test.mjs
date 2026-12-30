import { expect, test } from 'bun:test';
import { join } from 'node:path';

async function smoke({
  environment = 'staging',
  versionEnvironment = environment,
  state = 'ok',
} = {}) {
  const sha = 'a'.repeat(40);
  const responses = {
    '/health': { status: 'ok' },
    '/ready': {
      status: 'ok',
      environment,
      checks: [
        { name: 'state', state },
        { name: 'proxy', state: 'skipped' },
        { name: 'telemetry', state: 'ok' },
      ],
    },
    '/version': { sha, environment: versionEnvironment, version: '0.1.0' },
  };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => Response.json(responses[new URL(request.url).pathname]),
  });
  try {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'smoke.mjs')], {
      env: { OSTIA_ENVIRONMENT: 'staging', OSTIA_API_URL: server.url.toString(), RELEASE_SHA: sha },
      stderr: 'pipe',
      stdout: 'pipe',
    });
    const exit = await child.exited;
    return { exit, log: await new Response(exit ? child.stderr : child.stdout).text() };
  } finally {
    await server.stop(true);
  }
}

test('a matching staging API can skip the optional proxy', async () => {
  const result = await smoke();
  expect(result.exit).toBe(0);
  expect(result.log).toContain('smoke.ok');
});

test('deployment smoke requires a working database even when readiness reports ok', async () => {
  const result = await smoke({ state: 'skipped' });
  expect(result.exit).toBe(1);
  expect(result.log).toContain('PostgreSQL');
});

test('the same release SHA on a different target is not staging evidence', async () => {
  for (const target of [{ environment: 'development' }, { versionEnvironment: 'production' }]) {
    const result = await smoke(target);
    expect(result.exit).toBe(1);
    expect(result.log).toContain('environment');
  }
});
