import { describe, expect, test } from 'bun:test';
import { SENTRY_FIXTURE } from '@ostia/contracts';
import type { SentryAccountDocument } from '../../src/modules/sentry/account';
import { SentryConnectionService } from '../../src/modules/sentry/connection-service';
import { SentryActions } from '../../src/modules/sentry/products/actions';
import { SentryDetailService } from '../../src/modules/sentry/products/detail';
import { SentryInventoryService } from '../../src/modules/sentry/products/inventory';
import { sentryUpstream, type SentryUpstreamScenario } from '../support/fixtures/sentry-upstream';

const document: SentryAccountDocument = {
  account: 'apps',
  token: SENTRY_FIXTURE.authToken,
  scope: {},
};

const inventory = (scenario: SentryUpstreamScenario) =>
  new SentryInventoryService({ fetch: sentryUpstream(scenario).fetch });

describe('Sentry upstream replay', () => {
  test('a healthy answer follows the Link header across project pages', async () => {
    const upstream = sentryUpstream('ok');
    const report = await new SentryInventoryService({ fetch: upstream.fetch }).inventory(document);
    // 105 projects in the first organization and one in the second.
    expect(report.resources).toHaveLength(106);
    expect(new Set(report.resources.map(({ id }) => id)).size).toBe(106);
    expect(report.resources[0]).toMatchObject({
      id: '1000',
      kind: 'sentry-project',
      name: 'project-001',
      metadata: { Organization: 'fixture-org', Platform: 'javascript' },
    });
    // Organizations: one page. Fixture org: two pages (100 then 5). Other org: one.
    expect(report.pages).toBe(4);
    expect(report.partial).toBe(false);
    expect(report.services).toEqual([{ service: 'projects', state: 'ok' }]);
    const projectCalls = upstream.calls.filter((call) => call.includes('/fixture-org/projects/'));
    expect(projectCalls).toHaveLength(2);
    expect(projectCalls[1]).toContain('cursor=100');
  });

  test('the organization scope narrows the reads', async () => {
    const upstream = sentryUpstream('ok');
    const report = await new SentryInventoryService({ fetch: upstream.fetch }).inventory({
      ...document,
      scope: { organization: 'fixture-org' },
    });
    expect(report.resources).toHaveLength(105);
    expect(upstream.calls.some((call) => call.includes('/other-org/'))).toBe(false);
  });

  test('one organization failing keeps the others and marks the report partial', async () => {
    const report = await inventory('org-failure').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/other-org/u);
    expect(report.services[0]).toMatchObject({ service: 'projects', state: 'partial' });
    expect(report.resources.length).toBeGreaterThan(0);
  });

  test('a repeated Link cursor stops the walk and records the warning', async () => {
    const report = await inventory('repeated').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/repeated a Link cursor/u);
    expect(report.resources).toHaveLength(106);
  });

  test('the organization list failing is an error with the original classification', async () => {
    for (const scenario of [
      'unauthorized',
      'forbidden',
      'timeout',
      'rate-limit',
      'upstream',
    ] as const) {
      await expect(inventory(scenario).inventory(document)).rejects.toMatchObject({
        kind: scenario === 'rate-limit' ? 'rate-limited' : scenario,
      });
    }
  });
});

describe('Sentry detail and actions', () => {
  test('a listed project becomes an available section; an unknown one says so', async () => {
    const detail = new SentryDetailService(
      new SentryInventoryService({ fetch: sentryUpstream('ok').fetch }),
    );
    const found = await detail.detail(document, '1000');
    expect(found.sections[0]).toMatchObject({ label: 'Resource', status: 'available' });
    const missing = await detail.detail(document, 'unknown');
    expect(missing.sections[0]).toMatchObject({ label: 'Resource', status: 'unavailable' });
  });

  test('a partial inventory adds its warnings to the detail', async () => {
    const detail = new SentryDetailService(
      new SentryInventoryService({ fetch: sentryUpstream('org-failure').fetch }),
    );
    const found = await detail.detail(document, '1000');
    expect(found.sections.map(({ label }) => label)).toEqual(['Resource', 'Warnings']);
  });

  test('every baseline write action stays unsupported with a reason', async () => {
    const actions = new SentryActions();
    for (const action of ['read-issues', 'read-events', 'ingest-event'] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
    await expect(actions.act(document, { action: 'not-an-action' as never })).rejects.toThrow(
      /Unknown Sentry action/u,
    );
  });

  test('verify separates a rejected token from an unavailable read', async () => {
    expect(
      await new SentryConnectionService({ fetch: sentryUpstream('ok').fetch }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new SentryConnectionService({ fetch: sentryUpstream('forbidden').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new SentryConnectionService({ fetch: sentryUpstream('rate-limit').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'unavailable' });
  });
});
