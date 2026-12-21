import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRelease } from './manifest.mjs';
import { readAccessPolicy, readLockfilePackages, readSchemaVersions } from './source.mjs';

const SHA = 'a'.repeat(40);
const roots = [];

function fixtureRoot({ policyRevision = 2, contract = 'export const a = 1;\n' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ostia-release-'));
  roots.push(root);
  const write = (path, content) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  write('package.json', JSON.stringify({ name: 'ostia', packageManager: 'bun@1.4.5' }));
  write(
    'bun.lock',
    [
      '{',
      '  "lockfileVersion": 2,',
      '  "workspaces": {',
      '    "": { "name": "ostia" },',
      '  },',
      '  "packages": {',
      '    "left-pad": ["left-pad@1.0.0", "", {}, "sha512-x"],',
      '',
      '  }',
      '}',
      '',
    ].join('\n'),
  );
  write('packages/contracts/src/index.ts', contract);
  write('config/access-flows/catalog.yaml', 'schemaVersion: 1\n');
  write(
    'config/access-flows/policies.yaml',
    'schemaVersion: 1\npolicyRevision: ' + policyRevision + '\n',
  );
  write('packages/db/migrations/0001_a.sql', 'select 1;\n');
  write('packages/db/migrations/0002_b.sql', 'select 2;\n');
  write('packages/db/migrations/contract/0001_c.sql', 'select 3;\n');
  return root;
}

function release(root, overrides = {}) {
  return buildRelease({
    root,
    sha: SHA,
    repository: 'The-Resonance-Team/ostia',
    ref: 'refs/heads/main',
    workflow: 'release',
    runId: '42',
    ...overrides,
  });
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('release manifest', () => {
  test('records the release facts deterministically', () => {
    const root = fixtureRoot();
    const first = release(root);
    const second = release(root);
    const { manifest } = first;

    expect(first.manifestSource).toBe(second.manifestSource);
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.sha).toBe(SHA);
    expect(manifest.repository).toBe('The-Resonance-Team/ostia');
    expect(manifest.lockfileSha256).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(manifest.contractChecksum).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(manifest.contractFiles).toBe(1);
    expect(manifest.policy).toEqual({
      revision: 2,
      checksum: expect.stringMatching(/^sha256:[0-9a-f]{64}$/u),
    });
    expect(manifest.schemas).toEqual({ expand: '0002', contract: '0001' });
    expect(manifest.sbom).toMatchObject({ format: 'CycloneDX', specVersion: '1.5', components: 1 });
    expect(manifest.sourceDigest).toMatch(/^sha256:[0-9a-f]{64}$/u);
  });

  test('the SBOM lists each resolved package once with a purl', () => {
    const root = fixtureRoot();
    const { sbom } = release(root);
    expect(sbom.bomFormat).toBe('CycloneDX');
    expect(sbom.components).toHaveLength(1);
    expect(sbom.components[0]).toMatchObject({
      name: 'left-pad',
      version: '1.0.0',
      purl: 'pkg:npm/left-pad@1.0.0',
    });
  });

  test('provenance binds the manifest digest and the workflow inputs', () => {
    const root = fixtureRoot();
    const { provenance, manifestSource } = release(root);
    expect(provenance._type).toBe('https://in-toto.io/Statement/v1');
    expect(provenance.predicateType).toBe('https://slsa.dev/provenance/v1');
    expect(provenance.subject[0].digest.sha256).toBe(
      new Bun.CryptoHasher('sha256').update(manifestSource).digest('hex'),
    );
    expect(provenance.predicate.buildDefinition.externalParameters).toMatchObject({
      repository: 'The-Resonance-Team/ostia',
      sha: SHA,
      workflow: 'release',
      runId: '42',
    });
  });

  test('a contract edit changes the contract checksum and the source digest', () => {
    const root = fixtureRoot();
    const before = release(root).manifest;
    writeFileSync(join(root, 'packages/contracts/src/index.ts'), 'export const a = 2;\n');
    const after = release(root).manifest;
    expect(after.contractChecksum).not.toBe(before.contractChecksum);
    expect(after.sourceDigest).not.toBe(before.sourceDigest);
  });

  test('a policy revision edit changes the manifest policy block', () => {
    const root = fixtureRoot({ policyRevision: 7 });
    expect(release(root).manifest.policy.revision).toBe(7);
  });

  test('licenses come from installed packages and fall back to NOASSERTION', () => {
    const root = fixtureRoot();
    const unknown = release(root).sbom.components[0].licenses;
    expect(unknown).toEqual([{ license: { name: 'NOASSERTION' } }]);

    const packageDir = join(root, 'node_modules/left-pad');
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ license: 'MIT' }));
    const known = release(root).sbom.components[0].licenses;
    expect(known).toEqual([{ license: { id: 'MIT' } }]);
  });

  test('rejects a short commit', () => {
    const root = fixtureRoot();
    expect(() => release(root, { sha: 'abc123' })).toThrow('40-character');
  });
});

describe('release manifest CLI', () => {
  function gitFixture() {
    const root = fixtureRoot();
    const git = (...args) =>
      execFileSync(
        'git',
        ['-c', 'user.name=Ostia QA', '-c', 'user.email=qa@ostia.invalid', ...args],
        { cwd: root, encoding: 'utf8' },
      );
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'fixture');
    return { root, head: git('rev-parse', 'HEAD').trim() };
  }

  function run(root, args) {
    return spawnSync(process.execPath, [join(import.meta.dir, 'manifest.mjs'), ...args], {
      cwd: root,
      encoding: 'utf8',
    });
  }

  test('refuses a SHA that is not HEAD', () => {
    const { root, head } = gitFixture();
    const other = head === 'a'.repeat(40) ? 'b'.repeat(40) : 'a'.repeat(40);
    const result = run(root, ['--out', '.scratch/release', '--sha', other]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('does not match the checked-out commit');
  });

  test('refuses a dirty checkout', () => {
    const { root, head } = gitFixture();
    appendFileSync(join(root, 'packages/contracts/src/index.ts'), '// dirty\n');
    const result = run(root, ['--out', '.scratch/release', '--sha', head]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('requires a clean checkout');
  });

  test('writes the release documents for the checked-out HEAD', () => {
    const { root, head } = gitFixture();
    const result = run(root, ['--out', '.scratch/release', '--sha', head]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('"event":"release.manifest"');
  });
});

describe('source facts', () => {
  test('the policy reader requires a positive revision', () => {
    const root = fixtureRoot({ policyRevision: 1 });
    expect(readAccessPolicy(root).revision).toBe(1);
    writeFileSync(join(root, 'config/access-flows/policies.yaml'), 'schemaVersion: 1\n');
    expect(() => readAccessPolicy(root)).toThrow('policyRevision is missing');
  });

  test('the lockfile reader ignores workspaces and keeps resolved packages', () => {
    const root = fixtureRoot();
    expect(readLockfilePackages(root)).toEqual([{ name: 'left-pad', version: '1.0.0' }]);
  });

  test('schema versions come from the highest migration per namespace', () => {
    const root = fixtureRoot();
    expect(readSchemaVersions(root)).toEqual({ expand: '0002', contract: '0001' });
  });
});
