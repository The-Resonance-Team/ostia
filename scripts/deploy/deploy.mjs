#!/usr/bin/env bun
/**
 * Run the hosting adapter for one environment.
 *
 * Hosting is decided (ADR 0019: containers on one managed platform, Fly.io
 * selected; ADR 0021: Singapore), but the platform adapter is not committed
 * yet. Once it is, infra/<environment>/deploy.sh receives the release SHA and
 * performs the real deployment. Until then this script refuses to pretend a
 * deploy happened.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const argv = process.argv.slice(2);
const option = (name) => {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
};

const environment = option('--environment') ?? process.env.OSTIA_ENVIRONMENT;
const sha = option('--sha') ?? process.env.RELEASE_SHA;
if (!environment || !sha) {
  console.error(
    'Usage: bun scripts/deploy/deploy.mjs --environment <staging|production> --sha <commit>',
  );
  process.exit(2);
}

const adapter = 'infra/' + environment + '/deploy.sh';
if (!existsSync(adapter)) {
  console.error(
    'No deploy adapter at ' +
      adapter +
      '. Hosting is decided (ADR 0019), but the deploy adapter is not provisioned; refusing to fake a deploy. See docs/runbooks/staging.md.',
  );
  process.exit(1);
}

console.log(JSON.stringify({ event: 'deploy.start', environment, sha, adapter }));
const result = spawnSync('bash', [adapter], {
  stdio: 'inherit',
  env: { ...process.env, OSTIA_ENVIRONMENT: environment, RELEASE_SHA: sha },
});
if ((result.status ?? 1) !== 0) {
  console.error(
    JSON.stringify({ event: 'deploy.failed', environment, sha, status: result.status }),
  );
  process.exit(result.status ?? 1);
}
console.log(JSON.stringify({ event: 'deploy.complete', environment, sha }));
