#!/usr/bin/env bun
/**
 * Smoke a deployed environment through its public API.
 *
 * Checks liveness, readiness and that /version reports the commit that was
 * deployed. Run it after a deploy and from the staging runbook.
 */
const argv = process.argv.slice(2);
const option = (name) => {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
};

const baseUrl = option('--base-url') ?? process.env.OSTIA_API_URL;
const expectedEnvironment = process.env.OSTIA_ENVIRONMENT;
const expectedSha = option('--sha') ?? process.env.RELEASE_SHA;
if (!baseUrl) {
  console.error('Usage: bun scripts/deploy/smoke.mjs --base-url <url> [--sha <commit>]');
  process.exit(2);
}

async function get(path) {
  const response = await fetch(new URL(path, baseUrl), { signal: AbortSignal.timeout(5_000) });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(path + ' answered ' + response.status + ': ' + JSON.stringify(body));
  }
  return body;
}

try {
  const health = await get('/health');
  if (health?.status !== 'ok') throw new Error('/health is not ok: ' + JSON.stringify(health));

  const ready = await get('/ready');
  if (ready?.status !== 'ok') throw new Error('/ready is not ok: ' + JSON.stringify(ready));

  const version = await get('/version');
  if (expectedEnvironment) {
    if (ready.environment !== expectedEnvironment || version?.environment !== expectedEnvironment) {
      throw new Error('/ready and /version must report the target environment');
    }
    // A development API can report ready with its database unconfigured.
    if (!ready.checks?.some((check) => check.name === 'state' && check.state === 'ok')) {
      throw new Error('/ready did not confirm PostgreSQL connectivity');
    }
  }
  if (expectedSha && version?.sha !== expectedSha) {
    throw new Error('/version reports ' + version?.sha + ', expected ' + expectedSha);
  }

  console.log(
    JSON.stringify({
      event: 'smoke.ok',
      baseUrl,
      environment: ready.environment,
      version: version.version,
      sha: version.sha,
      checks: ready.checks.map((check) => check.name + ':' + check.state),
    }),
  );
} catch (error) {
  console.error(JSON.stringify({ event: 'smoke.failed', baseUrl, error: String(error) }));
  process.exit(1);
}
