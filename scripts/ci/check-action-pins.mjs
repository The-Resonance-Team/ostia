#!/usr/bin/env bun
/**
 * Fail when a workflow uses a GitHub Action through a mutable ref.
 *
 * A tag or branch can be moved to different code, so every remote action is
 * pinned to a full commit SHA with the human-readable version in a comment.
 */
import { readdirSync, readFileSync } from 'node:fs';

const WORKFLOWS = '.github/workflows';
const PINNED = /@[0-9a-f]{40}$/u;
const USES = /^\s*(?:-\s*)?uses:\s*['"]?([^\s#'"]+)['"]?/u;

const findings = [];
let references = 0;

for (const name of readdirSync(WORKFLOWS).sort()) {
  if (!/\.ya?ml$/u.test(name)) continue;
  const file = `${WORKFLOWS}/${name}`;
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, index) => {
      const match = line.match(USES);
      if (!match) return;
      const reference = match[1];
      if (reference.startsWith('./')) return;
      references += 1;
      if (!PINNED.test(reference)) findings.push(`${file}:${index + 1}: ${reference}`);
    });
}

if (findings.length > 0) {
  console.error('Actions must be pinned to a full commit SHA:');
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}

console.log(`Action pinning: ${references} references pinned by SHA.`);
