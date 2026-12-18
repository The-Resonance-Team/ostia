#!/usr/bin/env bun
import { parseArgs } from 'node:util';
import { runExport } from './export/export';
import {
  EXPORT_FORMAT_VERSION,
  EXPORT_TOOL_NAME,
  EXPORT_TOOL_VERSION,
  parseTtl,
} from './export/format';

const HELP = `${EXPORT_TOOL_NAME} ${EXPORT_TOOL_VERSION} - export hosted Control state into an encrypted snapshot

Usage:
  bun run export -- --out <dir> --owner <workspace> [--d1 <sqlite>] [--local-dir <dir>]
                     [--ttl <duration>] [--fresh] [--keep-parts] [--quiet]

Sources (at least one):
  --d1 <path>        A D1-compatible SQLite database at Hub Control schema 0001-0007 (read-only)
  --local-dir <path> Hub's CONTROL_DATA_DIR (read-only)

Snapshot:
  --out <dir>        Export directory; use a path under .scratch in this repository
  --owner <name>     The target Workspace the snapshot is for
  --ttl <duration>   Snapshot lifetime after completion: 30s, 15m, 24h or 7d (default 7d)
  --fresh            Replace an earlier export in --out and ignore its checkpoint
  --keep-parts       Keep the plaintext parts and checkpoint after success

The snapshot passphrase is read from OSTIA_EXPORT_KEY (at least 16 characters).
`;

function fail(message: string): never {
  console.error(JSON.stringify({ event: 'export.failed', error: message }));
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    d1: { type: 'string' },
    'local-dir': { type: 'string' },
    out: { type: 'string' },
    owner: { type: 'string' },
    ttl: { type: 'string', default: '7d' },
    fresh: { type: 'boolean' },
    'keep-parts': { type: 'boolean' },
    quiet: { type: 'boolean' },
    help: { type: 'boolean' },
    version: { type: 'boolean' },
  },
  allowPositionals: false,
});

if (values.help) {
  console.log(HELP);
  process.exit(0);
}
if (values.version) {
  console.log(
    `${EXPORT_TOOL_NAME} ${EXPORT_TOOL_VERSION} (manifest format ${EXPORT_FORMAT_VERSION})`,
  );
  process.exit(0);
}

const passphrase = process.env.OSTIA_EXPORT_KEY;
if (!passphrase) fail('OSTIA_EXPORT_KEY is not set');
if (!values.out) fail('--out is required');
if (!values.owner) fail('--owner is required');
if (!values.d1 && !values['local-dir']) fail('Pass --d1, --local-dir, or both');

let ttlSeconds: number;
try {
  ttlSeconds = parseTtl(values.ttl);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

try {
  const result = await runExport({
    d1Path: values.d1,
    localDir: values['local-dir'],
    outDir: values.out,
    owner: values.owner,
    ttlSeconds,
    passphrase,
    fresh: values.fresh,
    keepParts: values['keep-parts'],
    log: values.quiet ? undefined : (event) => console.log(JSON.stringify(event)),
  });
  console.log(
    JSON.stringify({
      event: 'export.done',
      manifest: result.manifestPath,
      snapshot: result.snapshotPath,
      checksum: result.manifest.totals.checksum,
    }),
  );
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
