#!/usr/bin/env bun
import { parseArgs } from 'node:util';
import { keyringFromEnvironment } from '@ostia/credentials';
import { runImport } from './import';
import { snapshotPassphrase } from './snapshot';

const HELP = `ostia-import - import a Wave 7.1 hosted Control snapshot into a Workspace

Usage:
  bun run import -- --export-dir <dir> --workspace <slug> --database-url <url> [options]

Required:
  --export-dir <dir>     The export directory (manifest.json + snapshot)
  --workspace <slug>     The target Workspace slug; created when absent
  --database-url <url>   PostgreSQL connection string (or DATABASE_URL)

Options:
  --workspace-name <name>  Display name for a new Workspace (default: the slug)
  --workspace-id <uuid>    Reuse an existing Workspace id (must match the slug)
  --base-domain <domain>   Create the <slug>.<domain> subdomain host row
  --owner-user-id <uuid>   Make an existing user the Workspace owner
  --work-dir <dir>         Scratch directory (default: .scratch/import)
  --keep-work-dir          Keep the decrypted bundle after the run
  --credential-policy <p>  import (default) or reconnect
  --max-attempts <n>       Attempts for a transient database error (default 3)
  --quiet                  Do not print progress events

Environment:
  OSTIA_EXPORT_KEY             The snapshot passphrase (required)
  OSTIA_KMS_KEYS               The target keyring: JSON kid -> base64url key
  OSTIA_KMS_ACTIVE_KEY         The active key version
  OSTIA_IMPORT_HUB_STATE_KEY   Hub hosted-state field key (base64url), for Credentials
  OSTIA_IMPORT_HUB_MASTER_KEY  Hub Credentials document master key
`;

function fail(message: string): never {
  console.error(JSON.stringify({ event: 'import.failed', error: message }));
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    'export-dir': { type: 'string' },
    workspace: { type: 'string' },
    'workspace-name': { type: 'string' },
    'workspace-id': { type: 'string' },
    'base-domain': { type: 'string' },
    'owner-user-id': { type: 'string' },
    'database-url': { type: 'string' },
    'work-dir': { type: 'string' },
    'keep-work-dir': { type: 'boolean' },
    'credential-policy': { type: 'string' },
    'max-attempts': { type: 'string' },
    quiet: { type: 'boolean' },
    help: { type: 'boolean' },
  },
  allowPositionals: false,
});

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const passphrase = snapshotPassphrase(process.env);
const databaseUrl = values['database-url'] ?? process.env.DATABASE_URL;
const exportDir = values['export-dir'];
const workspace = values.workspace;
if (!passphrase) fail('OSTIA_EXPORT_KEY is not set');
if (!databaseUrl) fail('--database-url or DATABASE_URL is required');
if (!exportDir) fail('--export-dir is required');
if (!workspace) fail('--workspace is required');
const policy = values['credential-policy'] ?? 'import';
if (policy !== 'import' && policy !== 'reconnect') {
  fail('--credential-policy must be import or reconnect');
}

try {
  const result = await runImport({
    exportDir,
    databaseUrl,
    workspaceSlug: workspace,
    ...(values['workspace-name'] === undefined ? {} : { workspaceName: values['workspace-name'] }),
    ...(values['workspace-id'] === undefined ? {} : { workspaceId: values['workspace-id'] }),
    ...(values['base-domain'] === undefined ? {} : { baseDomain: values['base-domain'] }),
    ...(values['owner-user-id'] === undefined ? {} : { ownerUserId: values['owner-user-id'] }),
    workDir: values['work-dir'] ?? '.scratch/import',
    keepWorkDir: values['keep-work-dir'] ?? false,
    credentialPolicy: policy,
    ...(values['max-attempts'] === undefined
      ? {}
      : { maxAttempts: Number(values['max-attempts']) }),
    passphrase,
    keyring: keyringFromEnvironment(process.env),
    env: process.env,
    log: values.quiet ? undefined : (event) => console.log(JSON.stringify(event)),
  });
  console.log(
    JSON.stringify({
      event: 'import.done',
      status: result.status,
      runId: result.runId,
      workspaceId: result.workspaceId,
      counts: result.counts,
      units: result.units,
      quarantined: result.quarantine.length,
    }),
  );
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
