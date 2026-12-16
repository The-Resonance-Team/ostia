#!/usr/bin/env bun
/**
 * Wave 0.4 - license inventory for the Control extraction.
 *
 * Reads the direct dependencies of every Control workspace package, resolves
 * each one in the Hub install, and reports its license. Unresolved packages
 * and packages without a license field are gaps for Wave 1, not guesses.
 * Assets (dashboard template, provider marks, fonts, icon sets) are listed
 * from the Hub tree so the inventory covers more than npm code.
 *
 * Usage:
 *   bun scripts/migration/wave0-license-inventory.mjs           # markdown
 *   bun scripts/migration/wave0-license-inventory.mjs --json
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const hubDir = process.env.HUB_DIR ?? '/home/xiro/workspace/hub';
const baselineSha = 'c73fb6313f0037290c0f4356d7d383545aa036d6';
const args = new Set(process.argv.slice(2));
const workspaces = [
  'control/api',
  'control/ui',
  'control/mcp',
  'control/proxy',
  'packages/control-contracts',
];
const rootManifest = JSON.parse(readFileSync(join(hubDir, 'package.json'), 'utf8'));
const catalog = rootManifest.workspaces?.catalog ?? {};
const store = join(hubDir, 'node_modules/.bun');
const storeEntries = existsSync(store) ? readdirSync(store) : [];

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function licenseOf(manifest) {
  const value = manifest.license;
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof value.type === 'string') return value.type;
  return null;
}

/** Every installed copy of a package in the Bun store, highest version first. */
function installed(name) {
  const escaped = name.replace('/', '+');
  const found = [];
  for (const entry of storeEntries) {
    if (entry !== escaped && !entry.startsWith(escaped + '@')) continue;
    const manifestPath = join(store, entry, 'node_modules', name, 'package.json');
    if (existsSync(manifestPath)) {
      const manifest = readJson(manifestPath);
      found.push({ version: manifest.version, license: licenseOf(manifest), path: manifestPath });
    }
  }
  return found.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
}

function wanted(spec) {
  const resolved = spec.startsWith('catalog:') ? catalog[spec.slice('catalog:'.length)] : spec;
  if (!resolved || resolved.startsWith('workspace:') || resolved.startsWith('file:')) return null;
  const match = /(\d+)\.(\d+)\.(\d+)/u.exec(resolved);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    caret: resolved.startsWith('^'),
    tilde: resolved.startsWith('~'),
  };
}

function pick(versions, spec) {
  const target = wanted(spec);
  if (!target) return versions[0] ?? null;
  return (
    versions.find(({ version }) => {
      const [major, minor, patch] = version.split('.').map(Number);
      if (target.caret) return major === target.major;
      if (target.tilde) return major === target.major && minor === target.minor;
      return major === target.major && minor === target.minor && patch === target.patch;
    }) ??
    versions[0] ??
    null
  );
}

const rows = [];
const seen = new Set();
for (const workspace of workspaces) {
  const manifest = readJson(join(hubDir, workspace, 'package.json'));
  for (const field of ['dependencies', 'devDependencies']) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      if (spec.startsWith('workspace:') || name.startsWith('@hub/')) continue;
      const key = workspace + ':' + name;
      if (seen.has(key)) continue;
      seen.add(key);
      const versions = installed(name);
      const found = pick(versions, spec);
      rows.push({
        workspace,
        name,
        spec,
        version: found?.version ?? null,
        license: found?.license ?? null,
        installedVersions: versions.map(({ version }) => version),
      });
    }
  }
}
rows.sort((a, b) => a.workspace.localeCompare(b.workspace) || a.name.localeCompare(b.name));

const assets = [
  {
    item: 'Hub root LICENSE',
    path: 'LICENSE',
    license: 'MIT',
    holder: 'The Resonance Team',
    note: 'Repository license for Hub; Ostia declares its own.',
  },
  {
    item: 'Dashboard template',
    path: 'control/README.md (UI notes)',
    license: 'MIT',
    holder: 'Sat Naing (satnaing/shadcn-admin)',
    note: 'Template origin stated in the README.',
  },
  {
    item: 'UI LICENSE file',
    path: 'control/ui/LICENSE',
    license: 'MIT',
    holder: 'Sat Naing',
    note: 'Matches the dashboard-template origin; the Provider marks have a separate LICENSE.txt. See gap G1.',
  },
  {
    item: 'Provider marks license',
    path: 'control/ui/public/images/providers/LICENSE.txt',
    license: 'MIT (CC BY 4.0 for thesvg UI icons)',
    holder: 'thesvg.org',
    note: 'Brand marks remain trademarks of each Provider.',
  },
  {
    item: 'Provider marks sources',
    path: 'control/ui/public/images/providers/SOURCES.md',
    license: 'MIT / CC BY 4.0',
    holder: 'thesvg.org',
    note: 'Pinned at thesvg revision 51565f7a05e6cd7f53af6a75781110b4a3848ab5.',
  },
  {
    item: 'Fonts',
    path: 'control/ui/src/app/layout.tsx',
    license: 'OFL-1.1',
    holder: 'Inter and Manrope authors',
    note: 'Loaded through next/font/google; the OFL texts are not vendored. See gap G2.',
  },
  {
    item: 'Icon set @tabler/icons-react',
    path: 'control/ui/package.json',
    license: 'MIT',
    holder: 'Tabler',
    note: 'Direct dependency.',
  },
  {
    item: 'Icon set lucide-react',
    path: 'control/ui/package.json',
    license: 'ISC',
    holder: 'Lucide contributors',
    note: 'Direct dependency.',
  },
  {
    item: 'Icon set @radix-ui/react-icons',
    path: 'control/ui/package.json',
    license: 'MIT',
    holder: 'WorkOS',
    note: 'Direct dependency.',
  },
  {
    item: 'Clerk brand logos',
    path: 'control/ui/src/assets/clerk-logo.tsx',
    license: 'trademark',
    holder: 'Clerk',
    note: 'Brand asset, not an open-source license. Confirm usage or replace.',
  },
];

const summary = {
  baseline: baselineSha,
  workspaces: workspaces.length,
  dependencies: rows.length,
  withLicense: rows.filter((row) => row.license).length,
  unresolved: rows.filter((row) => !row.version).length,
  withoutLicense: rows.filter((row) => row.version && !row.license).length,
  byLicense: Object.fromEntries(
    [...new Set(rows.map((row) => row.license ?? 'UNRESOLVED'))]
      .sort()
      .map((license) => [
        license,
        rows.filter((row) => (row.license ?? 'UNRESOLVED') === license).length,
      ]),
  ),
  assets: assets.length,
};

if (args.has('--json')) {
  console.log(JSON.stringify({ summary, rows, assets }, null, 2));
} else {
  console.log('## Direct dependencies\n');
  console.log('| workspace | package | spec | resolved | license |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const row of rows) {
    console.log(
      '| ' +
        [
          row.workspace,
          row.name,
          row.spec,
          row.version ?? 'UNRESOLVED',
          row.license ?? 'UNRESOLVED',
        ].join(' | ') +
        ' |',
    );
  }
  console.log('\n## Assets\n');
  console.log('| item | path | license | holder | note |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const asset of assets)
    console.log(
      '| ' + [asset.item, asset.path, asset.license, asset.holder, asset.note].join(' | ') + ' |',
    );
  console.log('\n' + JSON.stringify(summary));
}
