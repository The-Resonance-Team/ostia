#!/usr/bin/env bun
/**
 * Wave 1.1 - verify the API check scope is honest.
 *
 * apps/api/tsconfig.json checks only the files whose transitive imports are
 * complete. This script recomputes that set from the source tree and the
 * Wave 0.1 dispositions:
 *
 * - every relative import that resolves to no file must map to a manifest row
 *   with disposition replace (the Wave 2 composition root owns it);
 * - a file is blocked when it imports a replace-owned module, directly or
 *   through another blocked file;
 * - the tsconfig include list must be exactly the files that are not blocked.
 *
 * A new file that imports something missing for any other reason, or a scope
 * list that silently drops a file that could be checked, fails here.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const MANIFEST = 'docs/migration/wave0/01-baseline-manifest.md';
const TSCONFIG = 'apps/api/tsconfig.json';
const API_ROOT = 'apps/api/';
const HUB_ROOT = 'control/api/';
const EXTENSIONS = ['', '.ts', '.tsx', '.d.ts', '.json', '.yaml'];

function dispositions() {
  const rows = new Map();
  for (const line of readFileSync(MANIFEST, 'utf8').split('\n')) {
    if (!line.startsWith('| control/')) continue;
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length < 8) continue;
    rows.set(cells[1], cells[6]);
  }
  return rows;
}

function apiFiles() {
  return execFileSync(
    'find',
    ['apps/api/src', 'apps/api/test', '-name', '*.ts', '-o', '-name', '*.tsx'],
    {
      encoding: 'utf8',
    },
  )
    .trim()
    .split('\n')
    .filter(Boolean)
    .sort();
}

function specifiers(text) {
  const found = [];
  const patterns = [
    /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]/gu,
    /import\s*['"]([^'"]+)['"]/gu,
    /import\(\s*['"]([^'"]+)['"]\s*\)/gu,
  ];
  for (const pattern of patterns) for (const match of text.matchAll(pattern)) found.push(match[1]);
  return found;
}

function resolve(from, spec) {
  if (!spec.startsWith('.')) return { kind: 'external' };
  const base = normalize(join(dirname(from), spec));
  for (const ext of EXTENSIONS) {
    if (existsSync(base + ext)) return { kind: 'file', path: base + ext };
  }
  for (const ext of ['.ts', '.tsx', '.json', '.yaml']) {
    if (existsSync(join(base, 'index' + ext)))
      return { kind: 'file', path: join(base, 'index' + ext) };
  }
  return { kind: 'missing', path: base };
}

function includeList() {
  const jsonc = readFileSync(TSCONFIG, 'utf8').replace(/^\s*\/\/.*$/gmu, '');
  return JSON.parse(jsonc)
    .include.map((path) => API_ROOT + path)
    .sort();
}

const rows = dispositions();
const files = apiFiles();
const fileSet = new Set(files);
const imports = new Map();
const blocked = new Set();
const problems = [];

for (const file of files) {
  const deps = [];
  for (const spec of specifiers(readFileSync(file, 'utf8'))) {
    const resolved = resolve(file, spec);
    if (resolved.kind === 'external') continue;
    if (resolved.kind === 'file') {
      if (fileSet.has(resolved.path)) deps.push(resolved.path);
      continue;
    }
    const hubPath = resolved.path.replace(new RegExp('^' + API_ROOT), HUB_ROOT);
    const disposition = rows.get(hubPath + '.ts') ?? rows.get(hubPath + '/index.ts');
    if (disposition !== 'replace') {
      problems.push(
        file +
          ' imports ' +
          spec +
          ' which resolves to no file and has no replace disposition (' +
          (disposition ?? 'not in the manifest') +
          ')',
      );
    } else {
      blocked.add(file);
    }
  }
  imports.set(file, deps);
}

let changed = true;
while (changed) {
  changed = false;
  for (const [file, deps] of imports) {
    if (blocked.has(file)) continue;
    if (deps.some((dep) => blocked.has(dep))) {
      blocked.add(file);
      changed = true;
    }
  }
}

const unblocked = files.filter((file) => !blocked.has(file)).sort();
const scope = includeList();
for (const file of unblocked)
  if (!scope.includes(file))
    problems.push('file is checkable but not in tsconfig include: ' + file);
for (const file of scope) {
  if (!fileSet.has(file))
    problems.push('tsconfig include names a file that does not exist: ' + file);
  else if (blocked.has(file)) problems.push('tsconfig include names a blocked file: ' + file);
}

console.log(
  'API scope: ' +
    scope.length +
    ' of ' +
    files.length +
    ' files checked; ' +
    blocked.size +
    ' blocked by replace-owned modules; ' +
    unblocked.length +
    ' checkable.',
);
if (problems.length) {
  console.error(problems.length + ' API scope problem(s):');
  for (const problem of problems) console.error('  ' + problem);
  process.exit(1);
}
