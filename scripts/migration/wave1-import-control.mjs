#!/usr/bin/env bun
/**
 * Wave 1.1 - import the Control snapshot from Hub into Ostia.
 *
 * Reads the Wave 0.1 manifest (docs/history/wave0/01-baseline-manifest.md),
 * copies every row whose disposition is `port` from the pinned Hub baseline,
 * and writes docs/history/wave1/provenance.csv. Rows with any other
 * disposition are recorded as not moved and are never copied.
 *
 * Ported text gets only the documented adaptations: package/path renames and
 * redaction of Hub-internal endpoints (hostnames, private addresses and the
 * Control deployment domains) for the public snapshot. The provenance
 * transforms column records every adaptation per path.
 *
 * The Hub checkout is read-only: files are read with `git show` at the
 * baseline SHA and nothing is written there.
 *
 * Usage:
 *   HUB_DIR=/home/xiro/workspace/hub bun scripts/migration/wave1-import-control.mjs --write
 *   HUB_DIR=/home/xiro/workspace/hub bun scripts/migration/wave1-import-control.mjs --check
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const MANIFEST = 'docs/history/wave0/01-baseline-manifest.md';
const PROVENANCE = 'docs/history/wave1/provenance.csv';
const HUB_DIR = process.env.HUB_DIR ?? '/home/xiro/workspace/hub';
const BASELINE_SHA = 'c73fb6313f0037290c0f4356d7d383545aa036d6';
const DISPOSITIONS = new Set(['port', 'replace', 'archive', 'retire']);

// Package and path renames applied to ported text files. Each entry is
// [from, to, appliesTo]. `appliesTo` is a prefix filter on the source path or
// null for every file.
const RENAMES = [
  ['@hub/control-contracts', '@ostia/contracts', null],
  ['@hub/control-api', '@ostia/api', null],
  ['@hub/control-ui', '@ostia/web', null],
  ['@hub/control-mcp', '@ostia/mcp', null],
  ['@hub/control-proxy', '@ostia/proxy', null],
  ['@hub/tsconfig', '@ostia/tsconfig', null],
  // The API reads the Flow policy YAML from the repo-level config tree.
  ['../../../docs/access-flows/', '../../../../config/access-flows/', 'control/api/src/flows/'],
  ['control/docs/access-flows/', 'config/access-flows/', 'control/api/'],
  // Product paths no longer carry the Hub working name.
  ['/etc/control/', '/etc/ostia/', 'control/api/'],
  // Tooling scripts keep their Hub-relative import of the API sources.
  ['../api/src/', '../../apps/api/src/', 'control/scripts/'],
  // The Ostia toolchain enables verbatimModuleSyntax and uses the shared
  // contracts package, so these ported files need their types named.
  [
    "import {\n  CanActivate,\n  ExecutionContext,\n  HttpException,\n  HttpStatus,\n  Injectable,\n  SetMetadata,\n} from '@nestjs/common';",
    "import type { CanActivate, ExecutionContext } from '@nestjs/common';\nimport { HttpException, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';",
    'control/api/src/quotas/free-allowance.guard.ts',
  ],
  [
    "if (body?.error === 'no_documentation_found')",
    "if ((body as { error?: string } | null)?.error === 'no_documentation_found')",
    'control/api/src/capabilities/ai/context7-ai.adapter.ts',
  ],
  [
    'const page: WorkRequestErrorPage = await response.json().catch(() => ({}));',
    'const page = (await response.json().catch(() => ({}))) as WorkRequestErrorPage;',
    'control/api/src/capabilities/database/oracle-cloud-databases.adapter.ts',
  ],
  [
    'const receipt = response.ok ? await response.json().catch(() => null) : null;',
    'const receipt = (response.ok ? await response.json().catch(() => null) : null) as {\n    channel_id?: string;\n  } | null;',
    'control/api/src/quotas/drift-forum.ts',
  ],
  // MCP access reads the narrow Credential port, not the adapter registry.
  [
    "import { CredentialAdapters } from '../credentials/credential-adapters';",
    "import { CredentialAccess } from '../credentials/credential-access';",
    'control/api/src/mcp-access/mcp-access.controller.ts',
  ],
  [
    'private readonly credentials: CredentialAdapters,',
    'private readonly credentials: CredentialAccess,',
    'control/api/src/mcp-access/mcp-access.controller.ts',
  ],
];

// Hub-internal endpoints are removed from the public snapshot: machine
// hostnames, network addresses and the Control deployment domains. The
// repository is public until Wave 10, so the port keeps the documents but not
// the reachable infrastructure identities. Only documentation rows are
// redacted; code and its fixtures keep the ported content. Service, Worker,
// D1, project and token names stay: they are configuration vocabulary, not
// endpoints.
//
// The rules are patterns, never the removed values, so this file does not
// reintroduce what the redaction removes. `xiro` is the public maintainer
// handle; a host name built on it is a Hub machine name.
const REDACTIONS = [
  [
    /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})(?:\/\d{1,2})?\b/gu,
    '<private-address>',
    'private address',
  ],
  [/\bxiro(?!thedev)[a-z0-9-]*\b/gu, 'hub-host', 'hub hostname'],
  [/\b[a-z0-9-]+\.resonance\.io\.vn\b/gu, '<domain>', 'deployment domain'],
];

// Upstream notices are kept together instead of looking like app licenses.
const SPECIAL_DESTINATIONS = new Map([
  ['control/ui/LICENSE', 'docs/legal/shadcn-admin-LICENSE'],
  ['control/docs/architecture.md', 'docs/architecture/runtime.md'],
  ['control/docs/flow-implementation-guide.md', 'docs/architecture/flows.md'],
  ['control/docs/production-readiness.md', 'docs/runbooks/release-readiness.md'],
  ['control/docs/quota-policy-review.md', 'docs/runbooks/quota-policy-review.md'],
  ['control/docs/analytics-center.md', 'docs/history/hub-analytics-center.md'],
]);

function destination(sourcePath) {
  if (SPECIAL_DESTINATIONS.has(sourcePath)) return SPECIAL_DESTINATIONS.get(sourcePath);
  const rules = [
    ['control/api/', 'apps/api/'],
    ['control/ui/', 'apps/web/'],
    ['control/mcp/', 'apps/mcp/'],
    ['control/proxy/', 'apps/proxy/'],
    ['control/docs/access-flows/', 'config/access-flows/'],
    ['control/scripts/', 'scripts/hub/'],
  ];
  for (const [from, to] of rules) {
    if (sourcePath.startsWith(from)) return to + sourcePath.slice(from.length);
  }
  throw new Error('No destination mapping for ' + sourcePath);
}

function manifestRows() {
  const rows = [];
  for (const line of readFileSync(MANIFEST, 'utf8').split('\n')) {
    if (!line.startsWith('| control/')) continue;
    const cells = line.split('|').map((cell) => cell.trim());
    // Drift rows have three columns (path | direction | explanation).
    if (cells.length < 8 || !DISPOSITIONS.has(cells[6])) continue;
    rows.push({
      path: cells[1],
      kind: cells[2],
      entry: cells[3],
      dependency: cells[4],
      consumer: cells[5],
      disposition: cells[6],
      owner: cells[7],
    });
  }
  return rows;
}

function hubFile(path) {
  return execFileSync('git', ['-C', HUB_DIR, 'show', BASELINE_SHA + ':' + path], {
    maxBuffer: 64 * 1024 * 1024,
  });
}

function transform(sourcePath, kind, contents) {
  let text = contents.toString('utf8');
  const applied = [];
  for (const [from, to, scope] of RENAMES) {
    if (scope && !sourcePath.startsWith(scope)) continue;
    if (!text.includes(from)) continue;
    text = text.split(from).join(to);
    applied.push(from + ' -> ' + to);
  }
  for (const [rule, to, label] of kind === 'docs' ? REDACTIONS : []) {
    if (!text.match(rule)) continue;
    text = text.replace(rule, to);
    applied.push('redacted: ' + label + ' -> ' + to);
  }
  return { contents: Buffer.from(text, 'utf8'), applied };
}

const mode = process.argv.includes('--check')
  ? 'check'
  : process.argv.includes('--write')
    ? 'write'
    : null;
if (!mode) {
  console.error('Usage: wave1-import-control.mjs --write | --check');
  process.exit(2);
}

const rows = manifestRows();
const lines = ['source_path,kind,owner,disposition,destination,status,transforms'];
let moved = 0;
let adapted = 0;
const missing = [];

for (const row of rows) {
  const dest = row.disposition === 'port' ? destination(row.path) : '';
  if (row.disposition !== 'port') {
    lines.push(
      [row.path, row.kind, row.owner, row.disposition, '', 'not moved: ' + row.disposition, '']
        .map((v) => '"' + v + '"')
        .join(','),
    );
    continue;
  }
  const { contents, applied } = transform(row.path, row.kind, hubFile(row.path));
  if (mode === 'write') {
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, contents);
  } else if (!existsSync(dest) || !readFileSync(dest).equals(contents)) {
    missing.push(dest);
  }
  if (applied.length) adapted += 1;
  moved += 1;
  lines.push(
    [row.path, row.kind, row.owner, row.disposition, dest, 'moved', applied.join('; ')]
      .map((v) => '"' + v + '"')
      .join(','),
  );
}

if (mode === 'write') {
  mkdirSync(dirname(PROVENANCE), { recursive: true });
  writeFileSync(PROVENANCE, lines.join('\n') + '\n');
  const counts = {};
  for (const row of rows) counts[row.disposition] = (counts[row.disposition] ?? 0) + 1;
  console.log('Manifest rows:', rows.length, JSON.stringify(counts));
  console.log('Moved', moved, 'paths;', adapted, 'adapted by renames; provenance at', PROVENANCE);
} else if (missing.length) {
  console.error(missing.length + ' moved paths are missing or differ from the baseline import:');
  for (const path of missing) console.error('  ' + path);
  process.exit(1);
} else {
  console.log('All ' + moved + ' port rows are present at their destination.');
}
