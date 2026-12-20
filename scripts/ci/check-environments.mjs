#!/usr/bin/env bun
/**
 * Check that staging and production are declared separately.
 *
 * infra/environments/environments.json names the required variables and the
 * few keys allowed to share a value. Every other value must differ between the
 * two example files, URL values must use a reserved .invalid host, and secret
 * examples must be obvious placeholders. Real values live only in GitHub
 * environment secrets, never in this repository.
 */
import { existsSync, readFileSync } from 'node:fs';

const MANIFEST = 'infra/environments/environments.json';
const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const environments = manifest.environments;
const shared = new Set(manifest.sharedKeys ?? []);
const secrets = new Set(manifest.secretKeys ?? []);
const urls = new Set(manifest.urlKeys ?? []);
const problems = [];

function readExample(path) {
  if (!existsSync(path)) {
    problems.push('missing example file ' + path);
    return new Map();
  }
  const values = new Map();
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) {
      problems.push(path + ' has a line without KEY=value: ' + trimmed);
      continue;
    }
    values.set(trimmed.slice(0, separator).trim(), trimmed.slice(separator + 1).trim());
  }
  return values;
}

const examples = Object.fromEntries(
  environments.map((name) => [name, readExample(manifest.files[name])]),
);

for (const key of manifest.requiredKeys) {
  for (const name of environments) {
    if (!examples[name].get(key)) problems.push(name + ' is missing ' + key);
  }
}

const rows = [];
for (const key of manifest.requiredKeys) {
  const values = environments.map((name) => examples[name].get(key) ?? '');
  const same = new Set(values).size === 1;
  rows.push({ key, values, same });
  if (same && !shared.has(key))
    problems.push(key + ' has the same value in staging and production');
  if (urls.has(key)) {
    for (const [index, value] of values.entries()) {
      try {
        const host = new URL(value).hostname;
        if (!host.endsWith('.invalid')) {
          problems.push(
            environments[index] + ' ' + key + ' must use a .invalid example host, got ' + host,
          );
        }
      } catch {
        problems.push(environments[index] + ' ' + key + ' is not a URL: ' + value);
      }
    }
  }
  if (secrets.has(key)) {
    for (const [index, value] of values.entries()) {
      if (!/replace-me|example|fake/u.test(value)) {
        problems.push(environments[index] + ' ' + key + ' must be an obvious fake placeholder');
      }
    }
  }
}

// The identity-provider callback is served on the apex (ADR 0022): the API's
// /auth/callback route requires the apex host, so the redirect URL shares the
// web origin's host and never the API host.
for (const name of environments) {
  const redirect = examples[name].get('OAUTH_REDIRECT_URL');
  const web = examples[name].get('OSTIA_WEB_URL');
  if (!redirect || !web) continue;
  let redirectUrl;
  let webUrl;
  try {
    redirectUrl = new URL(redirect);
    webUrl = new URL(web);
  } catch {
    continue; // the URL check above already reports a malformed value
  }
  if (redirectUrl.host !== webUrl.host) {
    problems.push(
      name + ' OAUTH_REDIRECT_URL must be on the apex ' + webUrl.host + ', got ' + redirectUrl.host,
    );
  }
  if (redirectUrl.pathname !== '/auth/callback') {
    problems.push(name + ' OAUTH_REDIRECT_URL must be /auth/callback, got ' + redirectUrl.pathname);
  }
}

const width = Math.max(...rows.map((row) => row.key.length));
console.log('Environment separation (' + environments.join(' vs ') + '):');
for (const row of rows) {
  const shown = row.values.map((value, index) =>
    secrets.has(row.key) ? '<redacted ' + environments[index] + '>' : value,
  );
  console.log(
    '  ' +
      row.key.padEnd(width) +
      '  ' +
      (row.same ? 'shared' : 'different') +
      '  ' +
      shown.join(' | '),
  );
}

if (problems.length > 0) {
  console.error(problems.length + ' environment problem(s):');
  for (const problem of problems) console.error('  ' + problem);
  process.exit(1);
}
console.log('Staging and production are declared separately with fake values only.');
