#!/usr/bin/env bun
/**
 * Format tracked files with Prettier, excluding the ported Control snapshot.
 *
 * Ported files stay byte-identical to the import transform
 * (scripts/migration/wave1-import-control.mjs --check), so formatting one
 * would fail the migration check. Their destinations are read from
 * docs/migration/wave1/provenance.csv.
 *
 * Usage:
 *   bun scripts/ci/format.mjs                     # check every tracked file
 *   bun scripts/ci/format.mjs --write             # format every tracked file
 *   bun scripts/ci/format.mjs --base origin/main  # check files changed since a ref
 *   bun scripts/ci/format.mjs --write src/a.ts    # format only the given files
 *
 * File arguments usually come from lint-staged. CI uses --base so a change is
 * checked without reformatting the whole historical tree.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const WRITE = argv.includes('--write');
const BASE = argv.includes('--base') ? argv[argv.indexOf('--base') + 1] : undefined;
const FILES = argv.filter(
  (arg, index) => arg !== '--write' && arg !== '--base' && argv[index - 1] !== '--base',
);

/** Destinations of rows the Wave 1.1 import moved into this repository. */
function portedFiles() {
  const rows = readFileSync('docs/migration/wave1/provenance.csv', 'utf8').split('\n').slice(1);
  const paths = new Set();
  for (const row of rows) {
    // Every cell is quoted in provenance.csv, so normalize before comparing.
    const cells = row.split(',').map((cell) => cell.trim().replaceAll('"', ''));
    if (cells[5] !== 'moved') continue;
    const destination = cells[4];
    if (destination) paths.add(destination);
  }
  return paths;
}

function gitLines(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
}

function baseFiles(ref) {
  // An all-zero SHA means a new branch or force push: check everything.
  if (!ref || /^0+$/u.test(ref)) return gitLines('ls-files');
  try {
    const mergeBase = execFileSync('git', ['merge-base', ref, 'HEAD'], { encoding: 'utf8' }).trim();
    return gitLines('diff', '--name-only', '--diff-filter=ACMR', mergeBase, '--');
  } catch {
    // A shallow clone or a force-pushed-away base: check the last commit.
    try {
      return gitLines('diff', '--name-only', '--diff-filter=ACMR', 'HEAD^', '--');
    } catch {
      return gitLines('ls-files');
    }
  }
}

const ported = portedFiles();
const candidates = (FILES.length > 0 ? FILES : BASE ? baseFiles(BASE) : gitLines('ls-files'))
  .map((file) => file.replace(/^\.\//u, ''))
  .filter((file) => !ported.has(file));

if (candidates.length === 0) {
  console.log('format: nothing to check');
  process.exit(0);
}

const args = ['prettier', WRITE ? '--write' : '--check', '--ignore-unknown', ...candidates];
execFileSync('bunx', args, { stdio: 'inherit' });
