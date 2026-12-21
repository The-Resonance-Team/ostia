#!/usr/bin/env bun
/**
 * Source facts that a release manifest records.
 *
 * Everything here is read from the checked-out tree so the same commit always
 * produces the same values: the lockfile digest, the contract checksum, the
 * access-flows policy revision and checksum, the schema versions and the
 * resolved dependency list the SBOM is built from.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const CATALOG_PATH = 'config/access-flows/catalog.yaml';
export const POLICY_PATH = 'config/access-flows/policies.yaml';
export const CONTRACTS_DIR = 'packages/contracts/src';
export const LOCKFILE = 'bun.lock';

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

/** JSON with object keys sorted at every depth, for stable digests. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key]));
    return '{' + entries.join(',') + '}';
  }
  return JSON.stringify(value);
}

function listFiles(directory) {
  const files = [];
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(directory);
  return files.sort();
}

/**
 * Digest of a directory: sorted relative paths and file bytes.
 * Moving or editing a file changes the digest; file order never does.
 */
export function hashFiles(root, directory) {
  const absolute = join(root, directory);
  if (!existsSync(absolute)) throw new Error(directory + ': directory is missing');
  const hash = createHash('sha256');
  const files = listFiles(absolute);
  for (const file of files) {
    hash.update(relative(root, file).split(sep).join('/'));
    hash.update('\0');
    hash.update(readFileSync(file));
    hash.update('\0');
  }
  return { sha256: hash.digest('hex'), files: files.length };
}

/** The access-flows policy revision and a digest of both policy documents. */
export function readAccessPolicy(root = '.') {
  const catalog = readFileSync(join(root, CATALOG_PATH));
  const policy = readFileSync(join(root, POLICY_PATH));
  const match = /^policyRevision:\s*(\d+)\s*$/mu.exec(policy.toString('utf8'));
  if (!match) throw new Error(POLICY_PATH + ': policyRevision is missing');
  const revision = Number(match[1]);
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new Error(POLICY_PATH + ': policyRevision must be a positive integer');
  }
  const checksum = sha256(
    Buffer.concat([
      Buffer.from(CATALOG_PATH + '\0'),
      catalog,
      Buffer.from('\0' + POLICY_PATH + '\0'),
      policy,
    ]),
  );
  return { revision, checksum };
}

/** Highest numbered migration per namespace, as the release schema versions. */
export function readSchemaVersions(root = '.') {
  const latest = (directory) => {
    const absolute = join(root, directory);
    if (!existsSync(absolute)) return null;
    const files = readdirSync(absolute)
      .filter((name) => /^\d{4}_.*\.sql$/u.test(name))
      .sort();
    return files.length ? files[files.length - 1].slice(0, 4) : null;
  };
  return {
    expand: latest('packages/db/migrations'),
    contract: latest('packages/db/migrations/contract'),
  };
}

/** Every resolved third-party package in the lockfile, sorted by name. */
export function readLockfilePackages(root = '.') {
  const source = readFileSync(join(root, LOCKFILE), 'utf8');
  const packages = [];
  let inPackages = false;
  for (const line of source.split('\n')) {
    if (!inPackages) {
      if (/^\s{2}"packages":\s*\{$/u.test(line)) inPackages = true;
      continue;
    }
    if (/^\s{2}\},?$/u.test(line)) break;
    const match = /^\s{4}"([^"]+)":\s*\["([^"]+)@([^"]+)"/u.exec(line);
    if (match) packages.push({ name: match[1], version: match[3] });
  }
  if (packages.length === 0) throw new Error(LOCKFILE + ': no resolved packages found');
  return packages.sort(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
}

/** License declared by the installed package, or NOASSERTION when unknown. */
export function installedLicense(root, name) {
  const path = join(root, 'node_modules', name, 'package.json');
  if (!existsSync(path)) return 'NOASSERTION';
  try {
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof manifest.license === 'string' && manifest.license.trim()) {
      return manifest.license.trim();
    }
    if (Array.isArray(manifest.licenses)) {
      const values = manifest.licenses
        .map((entry) => (typeof entry === 'string' ? entry : entry?.type))
        .filter(Boolean);
      if (values.length) return values.join(' OR ');
    }
  } catch {
    return 'NOASSERTION';
  }
  return 'NOASSERTION';
}

/** The pinned Bun toolchain from packageManager. */
export function readToolchain(root = '.') {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const packageManager =
    typeof manifest.packageManager === 'string' ? manifest.packageManager : 'unknown';
  const bun = packageManager.startsWith('bun@') ? packageManager.slice(4) : 'unknown';
  return { bun, packageManager };
}
