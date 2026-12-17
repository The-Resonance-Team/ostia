import { describe, expect, test } from 'bun:test';
import { TURSO_FIXTURE } from '@ostia/contracts';
import type { TursoAccountDocument } from '../../src/modules/turso/account';
import { TursoConnectionService } from '../../src/modules/turso/connection-service';
import {
  isTursoAmbiguousFailure,
  isTursoPermissionRejection,
  type TursoApiError,
} from '../../src/modules/turso/errors';
import { TursoInventoryService } from '../../src/modules/turso/products/inventory';
import { tursoUpstream, type TursoUpstreamScenario } from '../support/fixtures/turso-upstream';

const document: TursoAccountDocument = {
  account: 'apps',
  apiToken: TURSO_FIXTURE.apiToken,
  scope: {},
};

const inventory = (scenario: TursoUpstreamScenario) =>
  new TursoInventoryService({ fetch: tursoUpstream(scenario).fetch });

async function inventoryFailure(scenario: TursoUpstreamScenario): Promise<TursoApiError> {
  try {
    await inventory(scenario).inventory(document);
  } catch (error) {
    return error as TursoApiError;
  }
  throw new Error('the inventory read should have failed');
}

describe('Turso upstream replay', () => {
  test('a healthy answer lists both organizations with real headroom', async () => {
    const report = await inventory('ok').inventory(document);
    expect(report.resources.map(({ name }) => name).sort()).toEqual(['app', 'control']);
    expect(report.headroomPercent).toBe(99);
    expect(report.partial).toBe(false);
  });

  test('a denied organization keeps the other as partial', async () => {
    const report = await inventory('partial').inventory(document);
    expect(report.resources.map(({ name }) => name)).toEqual(['app']);
    expect(report.partial).toBe(true);
    expect(report.organizations.find(({ slug }) => slug === 'hub')).toMatchObject({
      headroomPercent: null,
    });
  });

  test('a forbidden usage read leaves headroom unknown, never zero', async () => {
    const report = await inventory('usage-forbidden').inventory(document);
    expect(report.resources).toHaveLength(2);
    expect(report.headroomPercent).toBeNull();
    expect(report.partial).toBe(false);
  });

  test('401 and 403 are rejections; 429 and a timeout are ambiguous', async () => {
    for (const scenario of ['unauthorized', 'forbidden'] as const) {
      const error = await inventoryFailure(scenario);
      expect(isTursoPermissionRejection(error)).toBe(true);
      expect(isTursoAmbiguousFailure(error)).toBe(false);
    }
    for (const scenario of ['rate-limit', 'timeout', 'upstream', 'malformed'] as const) {
      const error = await inventoryFailure(scenario);
      expect(isTursoPermissionRejection(error)).toBe(false);
      expect(isTursoAmbiguousFailure(error)).toBe(true);
    }
  });

  test('verify separates a rejected token from an unavailable check', async () => {
    expect(
      await new TursoConnectionService({ fetch: tursoUpstream('ok').fetch }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new TursoConnectionService({ fetch: tursoUpstream('forbidden').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new TursoConnectionService({ fetch: tursoUpstream('timeout').fetch }).verify(document),
    ).toMatchObject({ state: 'unavailable' });
  });

  test('the organization scope keeps one organization', async () => {
    const report = await inventory('ok').inventory({
      ...document,
      scope: { organizationSlug: 'hub' },
    });
    expect(report.resources.map(({ name }) => name)).toEqual(['control']);
  });
});
