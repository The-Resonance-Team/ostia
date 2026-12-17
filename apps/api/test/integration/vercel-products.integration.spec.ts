import { describe, expect, test } from 'bun:test';
import { VERCEL_FIXTURE } from '@ostia/contracts';
import type { VercelAccountDocument } from '../../src/modules/vercel/account';
import { VercelConnectionService } from '../../src/modules/vercel/connection-service';
import { VercelActions } from '../../src/modules/vercel/products/actions';
import { VercelDetailService } from '../../src/modules/vercel/products/detail';
import { VercelInventoryService } from '../../src/modules/vercel/products/inventory';
import { vercelUpstream, type VercelUpstreamScenario } from '../support/fixtures/vercel-upstream';

const document: VercelAccountDocument = {
  account: 'apps',
  token: VERCEL_FIXTURE.token,
  scope: { teamId: VERCEL_FIXTURE.teamId },
};

const inventory = (scenario: VercelUpstreamScenario) =>
  new VercelInventoryService({ fetch: vercelUpstream(scenario).fetch });

describe('Vercel upstream replay', () => {
  test('a healthy answer follows the until cursor and names every service', async () => {
    const upstream = vercelUpstream('ok');
    const report = await new VercelInventoryService({ fetch: upstream.fetch }).inventory(document);
    expect(report.resources.map(({ id }) => id)).toEqual(['dpl_first', 'dpl_second', 'dpl_third']);
    expect(report.pages).toBe(2);
    expect(report.partial).toBe(false);
    expect(report.services).toEqual([
      { service: 'deployments', state: 'ok' },
      {
        service: 'notifications',
        state: 'config-only',
        message: expect.stringMatching(/no Vercel notification adapter/u),
      },
      {
        service: 'observability',
        state: 'config-only',
        message: expect.stringMatching(/no Vercel observability adapter/u),
      },
    ]);
    expect(upstream.calls[1]).toContain('until=1540095775951');
    expect(upstream.calls[0]).toContain(`teamId=${VERCEL_FIXTURE.teamId}`);
    expect(upstream.calls[0]).toContain('limit=100');
  });

  test('a repeated cursor stops the walk and records the warning', async () => {
    const report = await inventory('repeated').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/repeated a pagination cursor/u);
    expect(report.resources.map(({ id }) => id)).toEqual(['dpl_first', 'dpl_second', 'dpl_third']);
  });

  test('a later page failing keeps the first page and marks the report partial', async () => {
    const report = await inventory('partial').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.resources.map(({ id }) => id)).toEqual(['dpl_first', 'dpl_second']);
    expect(report.warnings[0]).toMatch(/stopped after 1 page/u);
  });

  test('the first page failing is an error with the original classification', async () => {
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

  test('one service can be read alone, and a config-only one makes no request', async () => {
    const upstream = vercelUpstream('ok');
    const service = new VercelInventoryService({ fetch: upstream.fetch });
    const report = await service.inventory(document, 'notifications');
    expect(report.resources).toEqual([]);
    expect(report.pages).toBe(0);
    expect(report.services).toEqual([
      {
        service: 'notifications',
        state: 'config-only',
        message: expect.stringMatching(/no Vercel notification adapter/u),
      },
    ]);
    expect(upstream.calls).toEqual([]);
  });

  test('a deployment keeps its projected metadata and its console link', async () => {
    const report = await inventory('ok').inventory(document);
    const first = report.resources[0]!;
    expect(first.name).toBe('web');
    expect(first.consoleUrl).toBe('https://web-9jaeg38me.vercel.app');
    expect(first.metadata).toMatchObject({
      Status: 'READY',
      Environment: 'production',
      'Project ID': 'prj_web',
    });
  });
});

describe('Vercel detail and actions', () => {
  test('a listed resource becomes an available section; an unknown one says so', async () => {
    const detail = new VercelDetailService(
      new VercelInventoryService({ fetch: vercelUpstream('ok').fetch }),
    );
    const found = await detail.detail(document, 'dpl_first');
    expect(found.sections[0]).toMatchObject({ label: 'Resource', status: 'available' });
    expect(found.consoleUrl).toBe('https://web-9jaeg38me.vercel.app');
    const missing = await detail.detail(document, 'dpl_unknown');
    expect(missing.sections[0]).toMatchObject({ label: 'Resource', status: 'unavailable' });
  });

  test('a partial inventory adds its warnings to the detail', async () => {
    const detail = new VercelDetailService(
      new VercelInventoryService({ fetch: vercelUpstream('partial').fetch }),
    );
    const found = await detail.detail(document, 'dpl_first');
    expect(found.sections.map(({ label }) => label)).toEqual(['Resource', 'Warnings']);
  });

  test('every baseline write action stays unsupported with a reason', async () => {
    const actions = new VercelActions();
    for (const action of [
      'trigger-approved-deployment',
      'read-notification-configuration',
      'read-observations',
    ] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
    await expect(actions.act(document, { action: 'not-an-action' as never })).rejects.toThrow(
      /Unknown Vercel action/u,
    );
  });

  test('verify separates a rejected token from an unavailable read', async () => {
    expect(
      await new VercelConnectionService({ fetch: vercelUpstream('ok').fetch }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new VercelConnectionService({ fetch: vercelUpstream('forbidden').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new VercelConnectionService({ fetch: vercelUpstream('rate-limit').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'unavailable' });
  });
});
