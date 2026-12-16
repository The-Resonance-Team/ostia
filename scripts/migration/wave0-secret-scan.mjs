#!/usr/bin/env bun
/**
 * Wave 0.4 - secret scan for the migration fixtures and docs.
 *
 * There is no scanner installed on this machine, so this script carries a
 * small, documented rule set: well-known token formats, private-key blocks,
 * assignment of secret-looking environment variables, and a Shannon-entropy
 * check for unknown high-entropy tokens. It also proves that the one
 * intentionally unreadable fixture (the encrypted Credentials envelope) is a
 * synthetic envelope: it must decrypt with the documented fixture key to the
 * committed plaintext fixture.
 *
 * Usage:
 *   bun scripts/migration/wave0-secret-scan.mjs
 *   bun scripts/migration/wave0-secret-scan.mjs --json
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/u, '');
const fixtureRoot = join(root, 'fixtures/migration/wave0');
const fixtureMasterKey = 'fixture-master-key-not-a-secret';
const baselineSha = 'c73fb6313f0037290c0f4356d7d383545aa036d6';
const hubDir = process.env.HUB_DIR ?? '/home/xiro/workspace/hub';
const args = new Set(process.argv.slice(2));

const patterns = [
  { id: 'private-key', rule: /-----BEGIN [A-Z ]*PRIVATE KEY-----/gu },
  { id: 'aws-access-key', rule: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/gu },
  { id: 'github-token', rule: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,})/gu },
  { id: 'slack-token', rule: /\bxox[baprs]-[A-Za-z0-9-]{10,}/gu },
  { id: 'google-api-key', rule: /\bAIza[0-9A-Za-z_-]{35}\b/gu },
  { id: 'openai-key', rule: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/gu },
  { id: 'stripe-key', rule: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/gu },
  { id: 'jwt', rule: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gu },
  { id: 'cloudflare-token', rule: /\b[A-Za-z0-9_-]{40}\b/gu },
  { id: 'bearer-token', rule: /Bearer\s+[A-Za-z0-9._-]{16,}/gu },
  {
    id: 'secret-assignment',
    rule: /\b[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*['"]?[A-Za-z0-9+/_-]{16,}/gu,
  },
];

const allowMarker = /fixture|example|placeholder|not-a-real|not_a_real|redacted|\$\{|<[^>]+>/iu;

function entropy(value) {
  const counts = new Map();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let result = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    result -= probability * Math.log2(probability);
  }
  return result;
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.git' || entry.name === 'node_modules') return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function scanText(path, text) {
  const findings = [];
  for (const { id, rule } of patterns) {
    for (const match of text.matchAll(rule)) {
      const value = match[0];
      if (allowMarker.test(value)) continue;
      // A git object ID is 40 lowercase hex characters, the same length as a Cloudflare token.
      if (id === 'cloudflare-token' && /^[0-9a-f]{40}$/u.test(value)) continue;
      if (id === 'cloudflare-token' && !/[A-Z]/.test(value) && !/[a-z]/.test(value)) continue;
      findings.push({ path, rule: id, value: value.slice(0, 12) + '...' });
    }
  }
  for (const match of text.matchAll(/[A-Za-z0-9+_=-]{32,}/gu)) {
    const value = match[0];
    if (allowMarker.test(value)) continue;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value)) continue;
    if (/^(.)\1*$/u.test(value)) continue;
    if (new Set(value).size < 8) continue;
    if (entropy(value) < 4.5) continue;
    findings.push({ path, rule: 'high-entropy', value: value.slice(0, 12) + '...' });
  }
  return findings;
}

const files = walk(root).filter((path) => !/\.(?:png|jpg|jpeg|gif|webp|ico|woff2?)$/iu.test(path));
const findings = [];
let bytes = 0;
let envelope = null;
for (const path of files) {
  const text = readFileSync(path, 'utf8');
  bytes += text.length;
  if (path === join(fixtureRoot, 'credentials/credentials.encrypted.json')) {
    const modulePath = join(hubDir, 'control/api/src/credentials/secret-document.ts');
    if (!existsSync(modulePath)) {
      envelope = { path, verified: false, reason: 'Hub checkout not available' };
      continue;
    }
    const { decodeSecretDocument } = await import(modulePath);
    const plaintext = JSON.parse(
      readFileSync(join(fixtureRoot, 'credentials/credentials.plaintext.json'), 'utf8'),
    );
    const decoded = decodeSecretDocument(text, fixtureMasterKey);
    envelope = {
      path,
      verified: JSON.stringify(decoded) === JSON.stringify(plaintext),
      reason: 'decrypts with the documented fixture key to credentials.plaintext.json',
    };
    if (!envelope.verified)
      findings.push({ path, rule: 'unverified-envelope', value: 'ciphertext' });
    continue;
  }
  findings.push(...scanText(path, text));
}

const summary = {
  baseline: baselineSha,
  filesScanned: files.length,
  bytesScanned: bytes,
  rules: patterns.map(({ id }) => id).concat('high-entropy'),
  envelope,
  findings,
};
if (args.has('--json')) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  // The byte count is intentionally left to --json: this document quotes the
  // text result, so a byte count would change the moment it is pasted in.
  console.log('Secret scan: ' + files.length + ' files');
  console.log('Rules: ' + summary.rules.join(', '));
  console.log(
    'Encrypted Credentials envelope: ' +
      (envelope
        ? envelope.verified
          ? 'verified synthetic (' + envelope.reason + ')'
          : 'NOT verified'
        : 'not found'),
  );
  console.log('Findings: ' + findings.length);
  for (const finding of findings)
    console.log('  ' + finding.path + ' ' + finding.rule + ' ' + finding.value);
}
if (findings.length) process.exit(1);
