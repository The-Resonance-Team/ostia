#!/usr/bin/env bun
/**
 * Provider conformance matrix.
 *
 * For every Provider in the catalog that is not disabled, run the evidence the
 * repository has for it and print one row per Provider:
 *
 *   contract  the Provider's contract and upstream-replay specs against a fake
 *             Provider server (test/contract, test/integration/<provider>-*)
 *   module    every spec under the Provider's module (routing, eligibility, ...)
 *   live      always "unverified": only a real Account can prove it
 *
 * Cross-Provider orchestration is a second table (the Router, gateway grants
 * and Flow policy specs) because it belongs to no single Provider.
 *
 * A Provider with no spec is "unverified", never green. The exit code is 1
 * only when a spec that exists fails, so the matrix is honest about gaps and
 * strict about regressions.
 *
 *   bun scripts/conformance/matrix.mjs [--json] [--provider <name>]
 *
 * Fixtures only. No network, no real credentials.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dir, '../..');
const API = join(ROOT, 'apps/api');

/** Parse `bun test` summary counts. Returns null when no summary is present. */
export function parseCounts(output) {
  const pass = /^\s*(\d+) pass\s*$/m.exec(output);
  const fail = /^\s*(\d+) fail\s*$/m.exec(output);
  if (!pass || !fail) return null;
  return { pass: Number(pass[1]), fail: Number(fail[1]) };
}

/** Collect `*.spec.ts` files below a directory. */
export function specsUnder(directory) {
  if (!existsSync(directory)) return [];
  const found = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...specsUnder(path));
    else if (entry.endsWith('.spec.ts')) found.push(path);
  }
  return found.sort();
}

/** One cell: unverified (no spec), pass, or fail, with the counts that back it. */
export function cell(files, run) {
  if (files.length === 0) return { status: 'unverified', pass: 0, fail: 0 };
  const counts = run(files);
  if (!counts) return { status: 'fail', pass: 0, fail: 1, note: 'no test summary' };
  return { status: counts.fail > 0 ? 'fail' : counts.pass > 0 ? 'pass' : 'unverified', ...counts };
}

function runBun(files) {
  const result = Bun.spawnSync(['bun', 'test', ...files.map((f) => relative(API, f))], {
    cwd: API,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return parseCounts(result.stdout.toString() + result.stderr.toString());
}

/**
 * A Provider's contract evidence: its spec under test/contract, plus the
 * upstream-replay specs that predate that folder and live under
 * test/integration as `<provider>-*.integration.spec.ts`. Platform specs
 * (`platform-*`) are never a Provider's.
 */
export function providerContractSpecs(provider) {
  const contract = specsUnder(join(API, 'test/contract')).filter(
    (f) => f.endsWith(`/${provider}.contract.spec.ts`) || f.includes(`/${provider}-`),
  );
  const replay = specsUnder(join(API, 'test/integration')).filter((f) =>
    f.includes(`/${provider}-`),
  );
  return [...contract, ...replay];
}

async function loadProviders() {
  const catalog = await import(join(API, 'src/providers/provider-catalog.ts'));
  const contracts = await import(join(ROOT, 'packages/contracts/src/index.ts'));
  const disabled = new Set(contracts.DISABLED_PROVIDER_NAMES ?? []);
  return catalog.PROVIDERS.map((p) => p.name).filter((name) => !disabled.has(name));
}

export function render(rows) {
  const width = Math.max(...rows.map((r) => r.provider.length), 8);
  const fmt = (c) =>
    c.status === 'unverified' ? 'unverified' : `${c.status} ${c.pass}/${c.pass + c.fail}`;
  const lines = [`${'provider'.padEnd(width)}  ${'contract'.padEnd(13)}${'module'.padEnd(13)}live`];
  for (const r of rows) {
    lines.push(
      `${r.provider.padEnd(width)}  ${fmt(r.contract).padEnd(13)}${fmt(r.module).padEnd(13)}${r.live.status}`,
    );
  }
  return lines.join('\n');
}

/** Orchestration evidence that spans Providers: routing, failover, grants. */
export const ORCHESTRATION = [
  ['router (headroom, pins, fallback on quota failure)', 'src/routing'],
  ['gateway grants (one Provider, service, operation)', 'src/modules/gateway-operations.spec.ts'],
  ['flow policy and catalog', 'src/flows'],
];

export function renderOrchestration(rows) {
  return rows.map((r) => `${r.name.padEnd(54)}${r.status} ${r.pass}/${r.pass + r.fail}`).join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.includes('--provider') ? args[args.indexOf('--provider') + 1] : null;
  const names = (await loadProviders()).filter((n) => !only || n === only);
  const rows = names.map((provider) => ({
    provider,
    contract: cell(providerContractSpecs(provider), runBun),
    module: cell(specsUnder(join(API, 'src/modules', provider)), runBun),
    live: { status: 'unverified' },
  }));
  const orchestration = only
    ? []
    : ORCHESTRATION.map(([name, path]) => {
        const target = join(API, path);
        const files = path.endsWith('.spec.ts')
          ? existsSync(target)
            ? [target]
            : []
          : specsUnder(target);
        return { name, ...cell(files, runBun) };
      });
  if (args.includes('--json'))
    console.log(JSON.stringify({ providers: rows, orchestration }, null, 2));
  else
    console.log(
      render(rows) + (orchestration.length ? '\n\n' + renderOrchestration(orchestration) : ''),
    );
  const failed =
    rows.some((r) => r.contract.status === 'fail' || r.module.status === 'fail') ||
    orchestration.some((o) => o.status === 'fail');
  const gaps = rows.filter((r) => r.contract.status === 'unverified').map((r) => r.provider);
  if (gaps.length) console.error(`\nNo contract spec (unverified): ${gaps.join(', ')}`);
  console.error('Live column is unverified for every Provider: it needs a real Account.');
  process.exit(failed ? 1 : 0);
}

if (import.meta.main) await main();
