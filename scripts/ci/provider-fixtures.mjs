#!/usr/bin/env bun
/**
 * Run the ported Provider contract fixtures and report coverage honestly.
 *
 * Every Provider in @ostia/contracts must have an entry in
 * provider-fixtures.json:
 *   active  - its contract spec runs here and must pass;
 *   blocked - the spec cannot import yet because a replace-owned module is
 *             missing; the entry names that module, and the lane fails once
 *             the module exists so the fixture is unblocked instead of
 *             silently staying parked;
 *   stub    - no fixture has been ported yet; the reason is printed.
 *
 * Stub and blocked Providers are explicit lines in the lane output, not a
 * silent pass.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const manifest = JSON.parse(readFileSync('scripts/ci/provider-fixtures.json', 'utf8'));
const contracts = readFileSync('packages/contracts/src/index.ts', 'utf8');
const list = /PROVIDER_NAMES\s*=\s*\[([\s\S]*?)\]\s*as const/u.exec(contracts);
if (!list) {
  console.error('Could not find PROVIDER_NAMES in packages/contracts/src/index.ts');
  process.exit(1);
}
const providers = [...list[1].matchAll(/'([^']+)'/gu)].map((match) => match[1]);
const problems = [];
let active = 0;
let parked = 0;

for (const provider of providers) {
  const entry = manifest[provider];
  if (!entry) {
    problems.push('provider ' + provider + ' has no entry in scripts/ci/provider-fixtures.json');
    continue;
  }

  if (entry.state === 'active') {
    if (!entry.spec || !existsSync(join(root, 'apps/api', entry.spec))) {
      problems.push(
        'provider ' + provider + ' is active but ' + (entry.spec ?? 'no spec') + ' does not exist',
      );
      continue;
    }
    const run = Bun.spawnSync(['bun', 'test', entry.spec], {
      cwd: join(root, 'apps/api'),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    if (run.exitCode !== 0) {
      problems.push(
        'provider ' +
          provider +
          ' contract failed (' +
          entry.spec +
          '):\n' +
          run.stdout.toString() +
          run.stderr.toString(),
      );
    } else {
      active += 1;
    }
    continue;
  }

  if (entry.state === 'blocked') {
    if (!entry.blockedBy) {
      problems.push('provider ' + provider + ' is blocked but names no blockedBy module');
    } else if (existsSync(join(root, 'apps/api', entry.blockedBy))) {
      problems.push(
        'provider ' +
          provider +
          ' is marked blocked by ' +
          entry.blockedBy +
          ', which now exists: mark the fixture active and run it',
      );
    } else {
      parked += 1;
      console.log(
        'STUB provider ' + provider + ': blocked by ' + entry.blockedBy + ' - ' + entry.reason,
      );
    }
    continue;
  }

  if (entry.state === 'stub') {
    parked += 1;
    console.log('STUB provider ' + provider + ': ' + entry.reason);
    continue;
  }

  problems.push('provider ' + provider + ' has unknown state ' + entry.state);
}

console.log(
  'Provider fixtures: ' +
    active +
    ' active, ' +
    parked +
    ' explicitly parked, ' +
    providers.length +
    ' Providers.',
);
if (problems.length > 0) {
  console.error(problems.length + ' provider fixture problem(s):');
  for (const problem of problems) console.error('  ' + problem);
  process.exit(1);
}
