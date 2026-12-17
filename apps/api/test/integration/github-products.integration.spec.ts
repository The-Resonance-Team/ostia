import { describe, expect, test } from 'bun:test';
import { GITHUB_FIXTURE } from '@ostia/contracts';
import type { GithubAccountDocument } from '../../src/modules/github/account';
import { GithubConnectionService } from '../../src/modules/github/connection-service';
import { GithubActions } from '../../src/modules/github/products/actions';
import { GithubDetailService } from '../../src/modules/github/products/detail';
import { GithubInventoryService } from '../../src/modules/github/products/inventory';
import { githubUpstream, type GithubUpstreamScenario } from '../support/fixtures/github-upstream';

const document: GithubAccountDocument = {
  account: 'apps',
  token: GITHUB_FIXTURE.token,
  scope: {},
};

const inventory = (scenario: GithubUpstreamScenario) =>
  new GithubInventoryService({ fetch: githubUpstream(scenario).fetch });

describe('GitHub upstream replay', () => {
  test('a healthy answer lists the workflows of admin repositories only', async () => {
    const upstream = githubUpstream('ok');
    const report = await new GithubInventoryService({ fetch: upstream.fetch }).inventory(document);
    expect(report.resources.map(({ id }) => id)).toEqual([
      'octo-org/control:161335',
      'octo-org/control:269289',
    ]);
    expect(report.resources[0]).toMatchObject({
      kind: 'github-workflow',
      name: 'Deploy',
      consoleUrl: 'https://github.com/octo-org/control/actions/workflows/deploy.yml',
      metadata: { Repository: 'octo-org/control', Status: 'active' },
    });
    // One repository page, one workflow page: the read-only repository is skipped.
    expect(report.pages).toBe(2);
    expect(report.partial).toBe(false);
    expect(report.services).toEqual([{ service: 'actions', state: 'ok' }]);
    expect(upstream.calls.some((call) => call.includes('/repos/octo-org/docs/'))).toBe(false);
    expect(upstream.calls[0]).toContain('per_page=100&page=1');
  });

  test('the repository list pages until a short page', async () => {
    const upstream = githubUpstream('paged');
    const report = await new GithubInventoryService({ fetch: upstream.fetch }).inventory(document);
    const repoCalls = upstream.calls.filter((call) => call.includes('/user/repos'));
    expect(repoCalls).toHaveLength(2);
    expect(repoCalls[1]).toContain('page=2');
    expect(report.resources).toHaveLength(2);
  });

  test('one repository failing keeps the others and marks the report partial', async () => {
    const report = await inventory('repo-failure').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/octo-org\/broken/u);
    expect(report.services[0]).toMatchObject({ service: 'actions', state: 'partial' });
  });

  test('the repository list failing is an error with the original classification', async () => {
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

  test('the scope narrows the repository list without widening it', async () => {
    const upstream = githubUpstream('ok');
    const service = new GithubInventoryService({ fetch: upstream.fetch });
    expect(
      (
        await service.inventory({
          ...document,
          scope: { organization: 'octo-org', repository: 'octo-org/control' },
        })
      ).resources,
    ).toHaveLength(2);
    expect(
      (
        await service.inventory({
          ...document,
          scope: { organization: 'someone-else' },
        })
      ).resources,
    ).toEqual([]);
  });
});

describe('GitHub detail and actions', () => {
  test('a listed workflow becomes an available section; an unknown one says so', async () => {
    const detail = new GithubDetailService(
      new GithubInventoryService({ fetch: githubUpstream('ok').fetch }),
    );
    const found = await detail.detail(document, 'octo-org/control:161335');
    expect(found.sections[0]).toMatchObject({ label: 'Resource', status: 'available' });
    expect(found.consoleUrl).toContain('deploy.yml');
    const missing = await detail.detail(document, 'octo-org/control:0');
    expect(missing.sections[0]).toMatchObject({ label: 'Resource', status: 'unavailable' });
  });

  test('a partial inventory adds its warnings to the detail', async () => {
    const detail = new GithubDetailService(
      new GithubInventoryService({ fetch: githubUpstream('repo-failure').fetch }),
    );
    const found = await detail.detail(document, 'octo-org/control:161335');
    expect(found.sections.map(({ label }) => label)).toEqual(['Resource', 'Warnings']);
  });

  test('every baseline write action stays unsupported with a reason', async () => {
    const actions = new GithubActions();
    for (const action of ['read-run', 'dispatch-approved-workflow'] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
    await expect(actions.act(document, { action: 'not-an-action' as never })).rejects.toThrow(
      /Unknown GitHub action/u,
    );
  });

  test('verify separates a rejected token from an unavailable read', async () => {
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const verified = new GithubConnectionService({
      fetch: async (input) =>
        String(input).includes('/actions/workflows')
          ? json({ total_count: 0, workflows: [] })
          : json([{ full_name: 'octo-org/control', permissions: { admin: true } }]),
    });
    expect(await verified.verify(document)).toMatchObject({ state: 'verified' });
    const rejected = new GithubConnectionService({
      fetch: async () => json({ message: 'Bad credentials' }, 401),
    });
    expect(await rejected.verify(document)).toMatchObject({ state: 'rejected' });
    const limited = new GithubConnectionService({
      fetch: async () => json({ message: 'slow down' }, 429),
    });
    expect(await limited.verify(document)).toMatchObject({ state: 'unavailable' });
  });
});
