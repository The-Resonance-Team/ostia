#!/usr/bin/env bun
/**
 * Wave 0.4 - compare the access-Flow policy YAML with the runtime Flow states.
 *
 * The policy YAML (control/docs/access-flows/{catalog,policies}.yaml) is only
 * half the answer: FlowPolicy resolves it at runtime into one state per Flow
 * and one state per issuance path. This script re-applies that resolution
 * against the Hub checkout, writes the result to
 * fixtures/migration/wave0/policy/flow-states.json, and reports where the
 * YAML, the runtime, the QA override and the Wave 0.2 matrix disagree.
 *
 * It is read-only against HUB_DIR. It uses Bun's built-in YAML parser, so it
 * needs no dependency install.
 *
 * Usage:
 *   bun scripts/migration/wave0-flow-policy.mjs            # write the fixture
 *   bun scripts/migration/wave0-flow-policy.mjs --check    # verify the fixture
 *   bun scripts/migration/wave0-flow-policy.mjs --table    # print the doc table
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/u, '');
const hubDir = process.env.HUB_DIR ?? '/home/xiro/workspace/hub';
const baselineSha = 'c73fb6313f0037290c0f4356d7d383545aa036d6';
const catalogPath = join(hubDir, 'control/docs/access-flows/catalog.yaml');
const policyPath = join(hubDir, 'control/docs/access-flows/policies.yaml');
const contractsPath = join(hubDir, 'packages/control-contracts/src/index.ts');
const registryPath = join(hubDir, 'control/api/src/providers/provider-catalog.ts');
const matrixPath = join(root, 'docs/migration/wave0/02-provider-matrix.csv');
const outPath = join(root, 'fixtures/migration/wave0/policy/flow-states.json');
const args = new Set(process.argv.slice(2));

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readArray(source, name) {
  const match = new RegExp('export const ' + name + ' = \\[([\\s\\S]*?)\\] as const;').exec(source);
  if (!match) throw new Error('cannot find ' + name);
  return [...match[1].matchAll(/'([^']+)'/gu)].map((entry) => entry[1]);
}

for (const path of [catalogPath, policyPath, contractsPath, registryPath]) {
  if (!existsSync(path))
    fail('Missing ' + path + '. Set HUB_DIR to a Hub checkout at ' + baselineSha + '.');
}

const catalog = Bun.YAML.parse(readFileSync(catalogPath, 'utf8'));
const policies = Bun.YAML.parse(readFileSync(policyPath, 'utf8'));
const contracts = readFileSync(contractsPath, 'utf8');
const registry = readFileSync(registryPath, 'utf8');
const providerNames = readArray(contracts, 'PROVIDER_NAMES');
const capabilities = readArray(contracts, 'CAPABILITIES');
const registeredProviders = [...registry.matchAll(/name: '([^']+)'/gu)].map((entry) => entry[1]);

/** FlowPolicy.effectiveState: the local QA override narrows everything but R2. */
function effectiveState(id, state, qa) {
  if (qa && id !== 'cloudflare.r2.single-native' && state.status === 'enabled') {
    return {
      status: 'disabled',
      reason: 'Only the Cloudflare R2 Flow is available during local QA.',
    };
  }
  return { status: state.status, ...(state.reason === undefined ? {} : { reason: state.reason }) };
}

/** FlowPolicy's constructor plus status(): resolve every catalog Flow. */
function runtimeStates(qa) {
  const definitions = new Map();
  for (const [provider, services] of Object.entries(catalog.providers)) {
    if (!providerNames.includes(provider)) continue;
    for (const [service, definition] of Object.entries(services)) {
      if (!capabilities.includes(definition.capability)) continue;
      for (const [profile, flow] of Object.entries(definition.flows)) {
        const id = provider + '.' + service + '.' + profile;
        const state = effectiveState(id, policies.flows[id] ?? policies.defaults, qa);
        const paths = {};
        for (const path of Object.keys(flow.paths ?? {})) {
          const explicit = policies.flows[id]?.paths?.[path];
          const fallback = path.startsWith('new-') ? policies.defaults.paths.provisioning : state;
          const pathState = state.status === 'enabled' ? (explicit ?? fallback) : state;
          paths[path] = { status: pathState.status, reason: pathState.reason ?? null };
        }
        definitions.set(id, { status: state.status, reason: state.reason ?? null, paths });
      }
    }
  }
  for (const id of Object.keys(catalog.otherFlows)) {
    const state = effectiveState(id, policies.flows[id] ?? policies.defaults, qa);
    definitions.set(id, { status: state.status, reason: state.reason ?? null, paths: {} });
  }
  // FlowPolicy.status(): retired wins, then the definition, then a disabled fallback.
  const resolve = (id) => {
    const retired = Object.hasOwn(policies.retired, id) ? policies.retired[id] : undefined;
    if (retired) return { status: 'retired', reason: retired.reason, paths: {} };
    return (
      definitions.get(id) ?? {
        status: 'disabled',
        reason: 'This Flow is no longer available.',
        paths: {},
      }
    );
  };
  return { definitions, resolve };
}

function yamlState(id) {
  const explicit = policies.flows[id];
  if (explicit)
    return { source: 'explicit', status: explicit.status, reason: explicit.reason ?? null };
  return { source: 'default', status: policies.defaults.status, reason: policies.defaults.reason };
}

const normal = runtimeStates(false);
const qa = runtimeStates(true);
const ids = [];
for (const [provider, services] of Object.entries(catalog.providers)) {
  for (const [service, definition] of Object.entries(services)) {
    for (const profile of Object.keys(definition.flows))
      ids.push(provider + '.' + service + '.' + profile);
  }
}
for (const id of Object.keys(catalog.otherFlows)) ids.push(id);
ids.sort();

const flows = ids.map((id) => {
  const [provider, service] = id.split('.');
  const runtime = normal.resolve(id);
  const qaRuntime = qa.resolve(id);
  const yaml = yamlState(id);
  return {
    id,
    provider,
    service,
    profile: id.split('.').slice(2).join('.'),
    yaml,
    runtime,
    qaRuntime,
    matrixServices: [],
  };
});

const byId = new Map(flows.map((flow) => [flow.id, flow]));
const retiredIds = Object.keys(policies.retired);
const mismatches = [];
for (const flow of flows) {
  if (!flow.runtime) mismatches.push({ kind: 'missing-runtime-state', flow: flow.id });
  if (flow.yaml.status !== flow.runtime.status && !retiredIds.includes(flow.id)) {
    mismatches.push({
      kind: 'yaml-runtime-status',
      flow: flow.id,
      yaml: flow.yaml.status,
      runtime: flow.runtime.status,
    });
  }
  if (flow.qaRuntime.status !== flow.runtime.status) {
    mismatches.push({
      kind: 'qa-override',
      flow: flow.id,
      runtime: flow.runtime.status,
      qaRuntime: flow.qaRuntime.status,
      reason: flow.qaRuntime.reason,
    });
  }
}
for (const id of Object.keys(policies.flows)) {
  if (!byId.has(id)) mismatches.push({ kind: 'policy-unknown-flow', flow: id });
  else {
    for (const path of Object.keys(policies.flows[id].paths ?? {})) {
      if (!(path in byId.get(id).runtime.paths))
        mismatches.push({ kind: 'policy-unknown-path', flow: id, path });
    }
  }
}
for (const id of retiredIds) {
  if (byId.has(id)) mismatches.push({ kind: 'retired-in-catalog', flow: id });
}
const fallback = flows.filter(
  (flow) => flow.runtime.reason === 'This Flow is no longer available.',
);
if (fallback.length)
  mismatches.push({ kind: 'runtime-fallback', flows: fallback.map((flow) => flow.id) });
if (registeredProviders.length !== providerNames.length) {
  mismatches.push({
    kind: 'registry-provider-count',
    registry: registeredProviders.length,
    contracts: providerNames.length,
  });
}

// Cross-check the enabled/disabled Flows against the Wave 0.2 matrix rows.
function csvCells(line) {
  const cells = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else current += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      cells.push(current);
      current = '';
    } else current += char;
  }
  cells.push(current);
  return cells;
}

let matrixRows = [];
if (existsSync(matrixPath)) {
  const lines = readFileSync(matrixPath, 'utf8').trim().split(/\r?\n/u);
  const header = csvCells(lines[0]);
  matrixRows = lines
    .slice(1)
    .map((line) => Object.fromEntries(header.map((name, index) => [name, csvCells(line)[index]])));
}
const explicit = flows.filter((flow) => flow.yaml.source === 'explicit');
for (const flow of explicit) {
  const prefix = flow.provider + ':' + flow.service + ':';
  flow.matrixServices = [
    ...new Set(
      matrixRows
        .filter((row) => (row.provider + ':' + row.service + ':').startsWith(prefix))
        .map((row) => row.status),
    ),
  ];
}

const counts = {
  catalogFlows: flows.length,
  providerFlows: flows.filter((flow) => !Object.hasOwn(catalog.otherFlows, flow.id)).length,
  otherFlows: Object.keys(catalog.otherFlows).length,
  providers: Object.keys(catalog.providers).length,
  enabled: flows.filter((flow) => flow.runtime.status === 'enabled').length,
  disabled: flows.filter((flow) => flow.runtime.status === 'disabled').length,
  retired: flows.filter((flow) => flow.runtime.status === 'retired').length,
  explicitPolicyEntries: Object.keys(policies.flows).length,
  pathOverrides: Object.values(policies.flows).reduce(
    (total, entry) => total + Object.keys(entry.paths ?? {}).length,
    0,
  ),
  retiredEntries: retiredIds.length,
  qaOverrides: flows.filter((flow) => flow.qaRuntime.status !== flow.runtime.status).length,
  mismatches: mismatches.length,
};

const document = {
  _provenance: {
    baseline: { repository: 'xirothedev/hub', sha: baselineSha },
    sources: [
      'control/docs/access-flows/catalog.yaml',
      'control/docs/access-flows/policies.yaml',
      'control/api/src/flows/flow-policy.ts',
      'control/api/src/flows/flow-config.ts',
      'control/api/src/providers/provider-catalog.ts',
      'packages/control-contracts/src/index.ts',
    ],
    generatedBy: 'scripts/migration/wave0-flow-policy.mjs',
    note: 'Flow states are resolved from the YAML, not read from a database. retired is empty at this baseline.',
  },
  policyRevision: policies.policyRevision,
  counts,
  flows,
  retired: retiredIds.map((id) => ({ id, reason: policies.retired[id].reason })),
  mismatches,
};

const output = JSON.stringify(document, null, 2) + '\n';
if (args.has('--check')) {
  if (!existsSync(outPath)) fail('Missing ' + outPath + '; run without --check first.');
  if (readFileSync(outPath, 'utf8') !== output) fail('flow-states.json is stale; regenerate it.');
  const expected = mismatches.filter((entry) => entry.kind === 'qa-override');
  const unexpected = mismatches.filter((entry) => entry.kind !== 'qa-override');
  if (expected.length) console.log('Expected QA overrides: ' + JSON.stringify(expected));
  if (unexpected.length) {
    console.error(JSON.stringify(unexpected, null, 2));
    fail('Flow policy comparison has ' + unexpected.length + ' unexpected mismatch(es).');
  }
  console.log('Flow policy matches: ' + JSON.stringify(counts));
} else if (args.has('--table')) {
  for (const flow of flows) {
    const paths = Object.entries(flow.runtime.paths)
      .map(([path, state]) => path + '=' + state.status)
      .join(' ');
    console.log(
      '| ' +
        flow.id +
        ' | ' +
        flow.yaml.source +
        ':' +
        flow.yaml.status +
        ' | ' +
        flow.runtime.status +
        ' | ' +
        (paths || '-') +
        ' | ' +
        (flow.matrixServices.length ? flow.matrixServices.join(', ') : '-') +
        ' |',
    );
  }
  console.log(JSON.stringify(counts));
} else {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, output);
  console.log('Wrote ' + outPath);
  console.log(JSON.stringify(counts));
  if (mismatches.length) console.log(JSON.stringify(mismatches, null, 2));
}
