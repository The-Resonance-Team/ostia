#!/usr/bin/env bun
/**
 * Lightweight credential-like scan of staged changes for the pre-commit hook.
 *
 * CI runs gitleaks over the whole history; this catches the obvious mistake
 * before it is committed. Findings print the file, line and pattern name, never
 * the matched value.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PATTERNS = [
  { name: 'private key block', pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/u },
  { name: 'AWS access key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/u },
  { name: 'GitHub token', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/u },
  { name: 'Slack token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/u },
  { name: 'Stripe live key', pattern: /\bsk_live_[A-Za-z0-9]{20,}\b/u },
];

const staged = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM', '-z'], {
  encoding: 'utf8',
})
  .split('\0')
  .filter(Boolean);

const findings = [];
for (const file of staged) {
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    continue; // Deleted or binary.
  }
  content.split('\n').forEach((line, index) => {
    for (const { name, pattern } of PATTERNS) {
      if (pattern.test(line)) findings.push({ file, line: index + 1, name });
    }
  });
}

if (findings.length > 0) {
  console.error('Possible credential in staged changes (values are not printed):');
  for (const finding of findings)
    console.error('  ' + finding.file + ':' + finding.line + ' ' + finding.name);
  console.error('Remove it, or use an obviously fake fixture value.');
  process.exit(1);
}
console.log('Staged secret scan: ' + staged.length + ' file(s) clean.');
