import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { CATALOG_CHECKS, loadFlowConfig } from './flow-config';

const root = new URL('../../../../', import.meta.url);
const catalog = readFileSync(new URL('config/access-flows/catalog.yaml', root), 'utf8');
const policies = readFileSync(new URL('config/access-flows/policies.yaml', root), 'utf8');

function error(catalogSource = catalog, policySource = policies): string {
  try {
    loadFlowConfig(catalogSource, policySource);
  } catch (failure) {
    return failure instanceof Error ? failure.message : String(failure);
  }
  throw new Error('expected the configuration to be rejected');
}

describe('the access Flow catalog', () => {
  test('loads the deployed catalog and policy', () => {
    const config = loadFlowConfig(catalog, policies);
    expect(config.flows.size).toBe(66);
    expect(config.policies.policyRevision).toBeGreaterThan(0);
  });

  test('declares exactly the validation checks the loader implements', () => {
    expect(loadFlowConfig(catalog, policies).policies.catalogValidation).toEqual([
      ...CATALOG_CHECKS,
    ]);
    const unknown = policies.replace(
      '  - retired-flow-ids-cannot-be-reused',
      '  - retired-flow-ids-cannot-be-reused\n  - made-up-check',
    );
    expect(error(catalog, unknown)).toContain('unknown catalog validation made-up-check');
    const missing = policies.replace('  - unique-stable-service-and-flow-ids\n', '');
    expect(error(catalog, missing)).toContain(
      'catalogValidation must declare unique-stable-service-and-flow-ids',
    );
  });

  test('covers every registered Provider capability', () => {
    const withoutAi = catalog.replace(
      'capability: ai\n      scope: [account, model]',
      'capability: storage\n      scope: [account, model]',
    );
    expect(error(withoutAi)).toContain('missing provider capability cloudflare:ai');
    const unknown = catalog.replace(
      '    workers-ai:\n      capability: ai',
      '    workers-ai:\n      capability: telepathy',
    );
    expect(error(unknown)).toContain('unknown provider capability cloudflare:telepathy');
  });

  test('resolves every rule and handler reference', () => {
    const brokenRule = policies.replace('  flow-status:\n', '  flow-status-renamed:\n');
    expect(error(catalog, brokenRule)).toContain('references unknown rule flow-status');
    const brokenPath = policies.replace(
      '      new-bucket:\n        status: disabled',
      '      not-a-path:\n        status: disabled',
    );
    expect(error(catalog, brokenPath)).toContain('references unknown issuance path not-a-path');
  });

  test('refuses to enable a Flow without an executable handler', () => {
    const enabled = policies.replace(
      'flows:\n',
      'flows:\n  oracle-cloud.network.single-control:\n    status: enabled\n',
    );
    expect(error(catalog, enabled)).toContain(
      'oracle-cloud.network.single-control has no executable access-key handler',
    );
  });

  test('keeps AI inference disabled until a handler and quota evidence exist', () => {
    const config = loadFlowConfig(catalog, policies);
    expect(config.policies.flows['ai.inference']).toMatchObject({
      status: 'disabled',
      reason: expect.any(String),
    });
    // Read the reason from a fresh load: toMatchObject may rewrite the
    // matched value with its asymmetric matcher.
    const reason = loadFlowConfig(catalog, policies).policies.flows['ai.inference']?.reason;
    expect(typeof reason).toBe('string');
    expect(reason?.length).toBeGreaterThan(0);
    const enabled = policies.replace(
      '  ai.inference:\n    status: disabled\n    reason: Enable after a scoped inference handler and account-scoped quota evidence are available.',
      '  ai.inference:\n    status: enabled',
    );
    expect(error(catalog, enabled)).toContain(
      'ai.inference requires a verified handler and quota evidence before it can be enabled',
    );
  });

  test('keeps a disabled Flow fully described', () => {
    const paused = policies.replace(
      '  cloudflare.r2.single-native:\n    status: enabled',
      '  cloudflare.r2.single-native:\n    status: disabled\n    reason: paused for maintenance',
    );
    const config = loadFlowConfig(catalog, paused);
    expect(config.policies.flows['cloudflare.r2.single-native']).toEqual({
      status: 'disabled',
      reason: 'paused for maintenance',
      paths: { 'new-bucket': { status: 'disabled', reason: expect.any(String) } },
    });
  });

  test('does not let a disabled Flow enable one of its paths', () => {
    const contradictory = policies.replace(
      `  cloudflare.r2.single-native:
    status: enabled
    paths:
      new-bucket:
        status: disabled
        reason: This provisioning path needs measured R2 allowance.`,
      `  cloudflare.r2.single-native:
    status: disabled
    reason: paused
    paths:
      new-bucket:
        status: enabled`,
    );
    expect(error(catalog, contradictory)).toContain(
      'cloudflare.r2.single-native cannot enable path new-bucket while the Flow is disabled',
    );
  });

  test('reserves retired Flow IDs', () => {
    const retired = policies.replace(
      'retired: {}',
      'retired:\n  cloudflare.d1.single-control:\n    reason: superseded',
    );
    expect(error(catalog, retired)).toContain(
      'retired Flow ID cloudflare.d1.single-control is still in the catalog',
    );
  });
});
