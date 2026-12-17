import { describe, expect, test } from 'bun:test';
import { NEON_FIXTURE } from '@ostia/contracts';
import type { NeonAccountDocument } from '../../src/modules/neon/account';
import { NeonConnectionService } from '../../src/modules/neon/connection-service';
import {
  isNeonAmbiguousFailure,
  isNeonPermissionRejection,
  type NeonApiError,
} from '../../src/modules/neon/errors';
import { NeonInventoryService } from '../../src/modules/neon/products/inventory';
import { neonUpstream, type NeonUpstreamScenario } from '../support/fixtures/neon-upstream';

const document: NeonAccountDocument = {
  account: 'apps',
  apiKey: NEON_FIXTURE.apiKey,
  scope: {},
};

const inventory = (scenario: NeonUpstreamScenario) =>
  new NeonInventoryService({ fetch: neonUpstream(scenario).fetch });

async function inventoryFailure(scenario: NeonUpstreamScenario): Promise<NeonApiError> {
  try {
    await inventory(scenario).inventory(document);
  } catch (error) {
    return error as NeonApiError;
  }
  throw new Error('the inventory read should have failed');
}

describe('Neon upstream replay', () => {
  test('a healthy answer follows the cursor and lists both projects', async () => {
    const report = await inventory('ok').inventory(document);
    expect(report.resources.map(({ id }) => id)).toEqual([
      NEON_FIXTURE.projectId,
      'winter-boat-259881',
    ]);
    expect(report.pages).toBe(2);
    expect(report.partial).toBe(false);
  });

  test('a denied later page keeps the first page as partial', async () => {
    const report = await inventory('partial').inventory(document);
    expect(report.resources.map(({ id }) => id)).toEqual([NEON_FIXTURE.projectId]);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/denied/u);
  });

  test('401 and 403 are rejections; 429 and a timeout are ambiguous', async () => {
    for (const scenario of ['unauthorized', 'forbidden'] as const) {
      const error = await inventoryFailure(scenario);
      expect(isNeonPermissionRejection(error)).toBe(true);
      expect(isNeonAmbiguousFailure(error)).toBe(false);
    }
    for (const scenario of ['rate-limit', 'timeout', 'upstream', 'malformed'] as const) {
      const error = await inventoryFailure(scenario);
      expect(isNeonPermissionRejection(error)).toBe(false);
      expect(isNeonAmbiguousFailure(error)).toBe(true);
    }
  });

  test('verify separates a rejected key from an unavailable check', async () => {
    expect(
      await new NeonConnectionService({ fetch: neonUpstream('ok').fetch }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new NeonConnectionService({ fetch: neonUpstream('unauthorized').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new NeonConnectionService({ fetch: neonUpstream('rate-limit').fetch }).verify(document),
    ).toMatchObject({ state: 'unavailable' });
  });

  test('the organization scope keeps only its projects', async () => {
    const report = await inventory('ok').inventory({
      ...document,
      scope: { organizationId: NEON_FIXTURE.organizationId },
    });
    expect(report.resources.map(({ id }) => id)).toEqual([NEON_FIXTURE.projectId]);
  });
});
