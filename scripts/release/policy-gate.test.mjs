import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPolicyGate } from './policy-gate.mjs';
import { readAccessPolicy } from './source.mjs';

const roots = [];

function fixtureRoot({ policy = 'schemaVersion: 1\npolicyRevision: 2\n' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ostia-policy-'));
  roots.push(root);
  const write = (path, content) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  write('config/access-flows/catalog.yaml', 'schemaVersion: 1\n');
  write('config/access-flows/policies.yaml', policy);
  return root;
}

function manifestFor(root) {
  const policy = readAccessPolicy(root);
  return { policy: { revision: policy.revision, checksum: 'sha256:' + policy.checksum } };
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe('access-flows policy gate', () => {
  test('passes when the checked-in policy is versioned', () => {
    const { policy, problems } = checkPolicyGate({ root: fixtureRoot() });
    expect(problems).toEqual([]);
    expect(policy.revision).toBe(2);
  });

  test('fails when a policy document is missing', () => {
    const root = fixtureRoot();
    rmSync(join(root, 'config/access-flows/policies.yaml'));
    const { problems } = checkPolicyGate({ root });
    expect(problems.join('\n')).toContain('required access-flows policy file is missing');
  });

  test('fails when the policy has no revision', () => {
    const { problems } = checkPolicyGate({ root: fixtureRoot({ policy: 'schemaVersion: 1\n' }) });
    expect(problems.join('\n')).toContain('policyRevision is missing');
  });

  test('passes when the release manifest records the current revision and checksum', () => {
    const root = fixtureRoot();
    const { problems } = checkPolicyGate({ root, manifest: manifestFor(root) });
    expect(problems).toEqual([]);
  });

  test('fails when the manifest is unversioned', () => {
    const root = fixtureRoot();
    const { problems } = checkPolicyGate({
      root,
      manifest: { policy: { revision: 'unversioned', checksum: 'none' } },
    });
    expect(problems.join('\n')).toContain('does not match the checked-in revision');
  });

  test('fails when the manifest recorded an older revision', () => {
    const root = fixtureRoot();
    const manifest = manifestFor(root);
    manifest.policy.revision = 1;
    const { problems } = checkPolicyGate({ root, manifest });
    expect(problems.join('\n')).toContain('does not match the checked-in revision');
  });

  test('fails when the policy changed without a new manifest checksum', () => {
    const root = fixtureRoot();
    const manifest = manifestFor(root);
    writeFileSync(
      join(root, 'config/access-flows/policies.yaml'),
      'schemaVersion: 1\npolicyRevision: 3\n',
    );
    const { problems } = checkPolicyGate({ root, manifest });
    expect(problems.join('\n')).toContain('checksum does not match');
  });

  test('fails when the manifest has no policy block', () => {
    const { problems } = checkPolicyGate({ root: fixtureRoot(), manifest: {} });
    expect(problems.join('\n')).toContain('no policy block');
  });
});
