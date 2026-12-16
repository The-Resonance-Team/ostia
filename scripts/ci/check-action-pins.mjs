#!/usr/bin/env bun
/**
 * Fail when a workflow or composite action uses a GitHub Action through a
 * mutable ref.
 *
 * A tag or branch can be moved to different code, so every remote action is
 * pinned to a full commit SHA with the human-readable version in a comment.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['.github/workflows', '.github/actions'];
const PINNED = /@[0-9a-f]{40}$/u;
const USES = /^\s*(?:-\s*)?uses:\s*['"]?([^\s#'"]+)['"]?/u;

function yamlFiles(directory) {
  const files = [];
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) files.push(...yamlFiles(path));
    else if (/\.ya?ml$/u.test(name)) files.push(path);
  }
  return files;
}

const findings = [];
let references = 0;

for (const directory of ROOTS) {
  for (const file of yamlFiles(directory)) {
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, index) => {
        const match = line.match(USES);
        if (!match) return;
        const reference = match[1];
        if (reference.startsWith('./')) return;
        references += 1;
        if (!PINNED.test(reference)) findings.push(file + ':' + (index + 1) + ': ' + reference);
      });
  }
}

if (findings.length > 0) {
  console.error('Actions must be pinned to a full commit SHA:');
  for (const finding of findings) console.error('  ' + finding);
  process.exit(1);
}

console.log('Action pinning: ' + references + ' references pinned by SHA.');
