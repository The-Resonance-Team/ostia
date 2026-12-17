import { describe, expect, test } from 'bun:test';
import { ATLAS_FIXTURE } from '@ostia/contracts';
import type { AtlasAccountDocument } from '../../src/modules/mongodb-atlas/account';
import { AtlasConnectionService } from '../../src/modules/mongodb-atlas/connection-service';
import {
  isAtlasAmbiguousFailure,
  isAtlasPermissionRejection,
  type AtlasApiError,
} from '../../src/modules/mongodb-atlas/errors';
import { AtlasInventoryService } from '../../src/modules/mongodb-atlas/products/inventory';
import {
  atlasUpstream,
  type AtlasUpstreamScenario,
} from '../support/fixtures/mongodb-atlas-upstream';

const document: AtlasAccountDocument = {
  account: 'apps',
  publicKey: ATLAS_FIXTURE.publicKey,
  privateKey: ATLAS_FIXTURE.privateKey,
  scope: {},
};

const inventory = (scenario: AtlasUpstreamScenario) =>
  new AtlasInventoryService({ fetch: atlasUpstream(scenario).fetch });

async function inventoryFailure(scenario: AtlasUpstreamScenario): Promise<AtlasApiError> {
  try {
    await inventory(scenario).inventory(document);
  } catch (error) {
    return error as AtlasApiError;
  }
  throw new Error('the inventory read should have failed');
}

describe('MongoDB Atlas upstream replay', () => {
  test('a healthy answer answers Digest, pages projects and lists clusters', async () => {
    const upstream = atlasUpstream('ok');
    const report = await new AtlasInventoryService({ fetch: upstream.fetch }).inventory(document);
    expect(report.resources.map(({ name }) => name).sort()).toEqual([
      `Cluster-${ATLAS_FIXTURE.projectId}`,
      'Cluster-5e2211c17a3e5a48f5497de4',
    ]);
    // Two project pages plus one cluster page per project.
    expect(report.pages).toBe(4);
    expect(upstream.challenged()).toBeGreaterThan(0);
    expect(report.partial).toBe(false);
  });

  test('a denied project keeps the other as partial', async () => {
    const report = await inventory('partial').inventory(document);
    expect(report.resources).toHaveLength(1);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/team/u);
  });

  test('401 and 403 are rejections; 429 and a timeout are ambiguous', async () => {
    for (const scenario of ['unauthorized', 'forbidden'] as const) {
      const error = await inventoryFailure(scenario);
      expect(isAtlasPermissionRejection(error)).toBe(true);
      expect(isAtlasAmbiguousFailure(error)).toBe(false);
    }
    for (const scenario of ['rate-limit', 'timeout', 'upstream', 'malformed'] as const) {
      const error = await inventoryFailure(scenario);
      expect(isAtlasPermissionRejection(error)).toBe(false);
      expect(isAtlasAmbiguousFailure(error)).toBe(true);
    }
  });

  test('verify answers the challenge and separates rejection from unavailability', async () => {
    expect(
      await new AtlasConnectionService({ fetch: atlasUpstream('ok').fetch }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new AtlasConnectionService({ fetch: atlasUpstream('unauthorized').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new AtlasConnectionService({ fetch: atlasUpstream('rate-limit').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'unavailable' });
  });

  test('the project scope keeps one project', async () => {
    const report = await inventory('ok').inventory({
      ...document,
      scope: { projectId: '5e2211c17a3e5a48f5497de4' },
    });
    expect(report.projects.map(({ id }) => id)).toEqual(['5e2211c17a3e5a48f5497de4']);
  });
});
