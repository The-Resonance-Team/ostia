#!/usr/bin/env bun
/**
 * Wave 2.2 - the dependency rules for Provider, contracts, platform and apps.
 *
 * The rules are import boundaries, checked on the source tree:
 *
 * - provider-boundary: a Provider's public entry point is
 *   `apps/api/src/providers/<name>/index.ts`. Code outside that Provider (another
 *   Provider or any other module) imports the entry point only - never an
 *   implementation file under it.
 * - job-controller: background jobs call business interfaces, not HTTP
 *   controllers: a job file must not import a `*.controller.ts`.
 * - platform-foundation: the platform layer (Workspaces, ingress, auth,
 *   Credential store) is the foundation; it must not import the API's feature or
 *   Provider modules.
 * - app-boundary: one app never imports another app's source; share through a
 *   package (@ostia/contracts).
 * - contracts-entry: `@ostia/contracts` is imported by its package entry, never
 *   a deep `src/` path.
 *
 * Usage:
 *   bun scripts/architecture/check-dependencies.mjs [--root <dir>]
 *   bun scripts/architecture/check-dependencies.mjs --self-test
 */
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, relative, sep } from 'node:path';

const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.d.ts', '.json'];
const SOURCE_ROOTS = ['apps', 'packages'];

/**
 * What the platform layer may import inside the API: itself plus the generic
 * primitives that carry no feature or Provider knowledge.
 */
const PLATFORM_ALLOWED = [
  'apps/api/src/platform/',
  'apps/api/src/shared/',
  'apps/api/src/record.ts',
  'apps/api/src/json-file.ts',
];

function sourceFiles(root) {
  const files = [];
  const walk = (directory) => {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === 'dist')
        continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(?:ts|tsx|mts)$/u.test(entry.name)) files.push(path);
    }
  };
  for (const name of SOURCE_ROOTS) walk(join(root, name));
  return files.sort();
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

function resolveRelative(from, spec) {
  const base = normalize(join(dirname(from), spec));
  for (const extension of EXTENSIONS) {
    try {
      readFileSync(base + extension);
      return base + extension;
    } catch {
      // try the next extension
    }
  }
  for (const extension of ['.ts', '.tsx', '.json']) {
    const path = join(base, 'index' + extension);
    try {
      readFileSync(path);
      return path;
    } catch {
      // try the next index
    }
  }
  return null;
}

const toPosix = (path) => path.split(sep).join('/');

/** `apps/api/src/providers/cloudflare/internal/x.ts` -> `cloudflare`. */
function providerOf(path) {
  const match = /(?:^|\/)apps\/api\/src\/providers\/([^/]+)\//u.exec(toPosix(path));
  return match?.[1];
}

function providerEntry(provider) {
  return 'apps/api/src/providers/' + provider + '/index.ts';
}

function appOf(path) {
  const match = /(?:^|\/)(apps\/[^/]+)\//u.exec(toPosix(path));
  return match?.[1];
}

/** A file that runs as a background job: the worker app, a jobs folder or a *.job.ts. */
function isJob(path) {
  const posix = toPosix(path);
  return (
    /(?:^|\/)apps\/worker\//u.test(posix) ||
    /(?:^|\/)(?:jobs?|tasks?|workers?)\//u.test(posix) ||
    /\.(?:job|worker)\.(?:ts|tsx|mts)$/u.test(posix)
  );
}

function violationsFor(root) {
  const violations = [];
  for (const file of sourceFiles(root)) {
    const text = readFileSync(file, 'utf8');
    const relativeFile = toPosix(relative(root, file));
    for (const spec of specifiers(text)) {
      if (spec.startsWith('@ostia/contracts/')) {
        violations.push({
          rule: 'contracts-entry',
          file: relativeFile,
          message: `imports "${spec}"; import @ostia/contracts from its package entry`,
        });
        continue;
      }
      if (!spec.startsWith('.')) continue;
      const resolved = resolveRelative(file, spec);
      if (!resolved) continue;
      const target = toPosix(relative(root, resolved));

      const fromProvider = providerOf(relativeFile);
      const toProvider = providerOf(target);
      if (toProvider) {
        const entry = providerEntry(toProvider);
        if (target !== entry && fromProvider !== toProvider) {
          violations.push({
            rule: 'provider-boundary',
            file: relativeFile,
            message: fromProvider
              ? `imports "${spec}" from sibling Provider "${toProvider}" outside its public entry point ${entry}`
              : `imports "${spec}" from Provider "${toProvider}" outside its public entry point ${entry}`,
          });
        }
      }

      if (isJob(relativeFile) && target.endsWith('.controller.ts')) {
        violations.push({
          rule: 'job-controller',
          file: relativeFile,
          message: `imports "${spec}": a job calls a business interface, not an HTTP controller`,
        });
      }

      if (
        relativeFile.startsWith('apps/api/src/platform/') &&
        target.startsWith('apps/api/src/') &&
        !PLATFORM_ALLOWED.some((allowed) => target.startsWith(allowed))
      ) {
        violations.push({
          rule: 'platform-foundation',
          file: relativeFile,
          message: `imports "${spec}": the platform layer must not depend on feature or Provider modules`,
        });
      }

      const fromApp = appOf(relativeFile);
      const toApp = appOf(target);
      if (fromApp && toApp && fromApp !== toApp) {
        violations.push({
          rule: 'app-boundary',
          file: relativeFile,
          message: `imports "${spec}" from ${toApp}; share code through a package`,
        });
      }
    }
  }
  return violations;
}

function report(root) {
  const violations = violationsFor(root);
  if (violations.length === 0) {
    console.log('Dependency rules: no violations.');
    return 0;
  }
  console.error(violations.length + ' dependency rule violation(s):');
  for (const { rule, file, message } of violations) console.error(`  [${rule}] ${file} ${message}`);
  return 1;
}

/** Writes a small tree and proves the checker catches exactly the planted violations. */
function selfTest() {
  const root = mkdtempSync(join(tmpdir(), 'ostia-dependency-'));
  const write = (path, contents) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  };
  try {
    write('apps/api/src/providers/cloudflare/index.ts', 'export const cloudflare = 1;\n');
    write('apps/api/src/providers/cloudflare/internal/secret.ts', 'export const secret = 1;\n');
    write('apps/api/src/providers/firecrawl/index.ts', 'export const firecrawl = 1;\n');
    write('apps/api/src/providers/firecrawl/internal/impl.ts', 'export const impl = 1;\n');
    write(
      'apps/api/src/providers/cloudflare/uses-sibling.ts',
      "import { impl } from '../firecrawl/internal/impl';\n",
    );
    write(
      'apps/api/src/directory.ts',
      "import { secret } from './providers/cloudflare/internal/secret';\n",
    );
    write(
      'apps/worker/src/cleanup.job.ts',
      "import { SettingsController } from '../../api/src/settings/settings.controller';\n",
    );
    write('apps/api/src/settings/settings.controller.ts', 'export class SettingsController {}\n');
    write(
      'apps/api/src/platform/foundation.ts',
      "import { secret } from '../providers/cloudflare/internal/secret';\n",
    );
    write(
      'apps/web/src/page.ts',
      "import { secret } from '../../api/src/providers/cloudflare/internal/secret';\n",
    );
    write(
      'apps/web/src/contracts.ts',
      "import type { Capability } from '@ostia/contracts/src/index';\n",
    );

    const found = violationsFor(root);
    const expected = [
      ['provider-boundary', 'apps/api/src/providers/cloudflare/uses-sibling.ts'],
      ['provider-boundary', 'apps/api/src/directory.ts'],
      ['job-controller', 'apps/worker/src/cleanup.job.ts'],
      ['app-boundary', 'apps/worker/src/cleanup.job.ts'],
      ['platform-foundation', 'apps/api/src/platform/foundation.ts'],
      ['provider-boundary', 'apps/api/src/platform/foundation.ts'],
      ['app-boundary', 'apps/web/src/page.ts'],
      ['provider-boundary', 'apps/web/src/page.ts'],
      ['contracts-entry', 'apps/web/src/contracts.ts'],
    ];
    const actual = found.map(({ rule, file }) => [rule, file]).sort();
    const wanted = expected.sort();
    const missing = wanted.filter(
      ([rule, file]) => !actual.some(([r, f]) => r === rule && f === file),
    );
    const extra = actual.filter(
      ([rule, file]) => !wanted.some(([r, f]) => r === rule && f === file),
    );
    if (missing.length || extra.length) {
      console.error('Dependency self-test failed.');
      for (const [rule, file] of missing) console.error('  missing: [' + rule + '] ' + file);
      for (const [rule, file] of extra) console.error('  unexpected: [' + rule + '] ' + file);
      return 1;
    }
    console.log(
      'Dependency self-test: ' + actual.length + ' planted violations caught, no false positives.',
    );
    return 0;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv.includes('--self-test')) process.exit(selfTest());
const rootIndex = process.argv.indexOf('--root');
const root = rootIndex === -1 ? process.cwd() : process.argv[rootIndex + 1];
process.exit(report(root));
