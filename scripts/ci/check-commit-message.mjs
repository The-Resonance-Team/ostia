#!/usr/bin/env bun
/**
 * Conventional Commits check for the commit-msg hook.
 *
 * Merge, revert and fixup/squash commits are exempt: git and rebase create
 * them, not the author.
 */
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: bun scripts/ci/check-commit-message.mjs <commit-msg-file>');
  process.exit(2);
}

const first = readFileSync(file, 'utf8').split('\n')[0].trim();
const exempt = /^(?:Merge |Revert |fixup! |squash! )/u.test(first);
const conventional =
  /^(?:feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\([a-z0-9.-]+\))?!?: \S/u;

if (exempt || conventional.test(first)) process.exit(0);

console.error('Commit messages must follow Conventional Commits, for example:');
console.error('  feat(api): add readiness probe');
console.error('  fix(ci): pin the checkout action');
console.error('Got: ' + JSON.stringify(first));
process.exit(1);
