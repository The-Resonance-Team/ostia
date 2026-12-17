import { describe, expect, test } from 'bun:test';
import { SUPABASE_FIXTURE } from '@ostia/contracts';
import type { SupabaseAccountDocument } from '../../src/modules/supabase/account';
import { SupabaseConnectionService } from '../../src/modules/supabase/connection-service';
import {
  isSupabaseAmbiguousFailure,
  isSupabasePermissionRejection,
  type SupabaseApiError,
} from '../../src/modules/supabase/errors';
import { SupabaseInventoryService } from '../../src/modules/supabase/products/inventory';
import {
  supabaseUpstream,
  type SupabaseUpstreamScenario,
} from '../support/fixtures/supabase-upstream';

const document: SupabaseAccountDocument = {
  account: 'apps',
  accessToken: SUPABASE_FIXTURE.accessToken,
  storageServiceKey: SUPABASE_FIXTURE.storageServiceKey,
  scope: { projectRef: SUPABASE_FIXTURE.projectRef },
};

const inventory = (scenario: SupabaseUpstreamScenario) =>
  new SupabaseInventoryService({ fetch: supabaseUpstream(scenario).fetch });

async function inventoryFailure(scenario: SupabaseUpstreamScenario): Promise<SupabaseApiError> {
  try {
    await inventory(scenario).inventory(document);
  } catch (error) {
    return error as SupabaseApiError;
  }
  throw new Error('the inventory read should have failed');
}

describe('Supabase upstream replay', () => {
  test('a healthy answer lists the project, its bucket and its function', async () => {
    const report = await inventory('ok').inventory(document);
    expect(report.resources.map(({ kind }) => kind)).toEqual([
      'supabase-project',
      'storage-bucket',
      'edge-function',
    ]);
    expect(report.partial).toBe(false);
  });

  test('a denied function surface keeps the project and bucket as partial', async () => {
    const report = await inventory('partial').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.resources.map(({ kind }) => kind)).toEqual([
      'supabase-project',
      'storage-bucket',
    ]);
    expect(report.warnings[0]).toMatch(/Could not read Supabase compute/u);
  });

  test('401 and 403 are rejections; 429 and a timeout are ambiguous', async () => {
    for (const scenario of ['unauthorized', 'forbidden'] as const) {
      const error = await inventoryFailure(scenario);
      expect(isSupabasePermissionRejection(error)).toBe(true);
      expect(isSupabaseAmbiguousFailure(error)).toBe(false);
    }
    for (const scenario of ['rate-limit', 'timeout', 'upstream', 'malformed'] as const) {
      const error = await inventoryFailure(scenario);
      expect(isSupabasePermissionRejection(error)).toBe(false);
      expect(isSupabaseAmbiguousFailure(error)).toBe(true);
    }
  });

  test('verify separates a rejected token from an unavailable check', async () => {
    expect(
      await new SupabaseConnectionService({ fetch: supabaseUpstream('ok').fetch }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new SupabaseConnectionService({
        fetch: supabaseUpstream('unauthorized').fetch,
      }).verify(document),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new SupabaseConnectionService({ fetch: supabaseUpstream('rate-limit').fetch }).verify(
        document,
      ),
    ).toMatchObject({ state: 'unavailable' });
  });

  test('the storage key is a separate plane from the management token', () => {
    const service = new SupabaseConnectionService();
    const connected = service.connect(undefined, {
      account: 'apps',
      supabaseAccessToken: SUPABASE_FIXTURE.accessToken,
      supabaseProjectRef: SUPABASE_FIXTURE.projectRef,
    });
    expect(connected.status.storage).toEqual({ configured: false });
    const withStorage = service.setStorageKey(
      connected.document,
      SUPABASE_FIXTURE.storageServiceKey,
    );
    expect(withStorage.document.accessToken).toBe(SUPABASE_FIXTURE.accessToken);
    expect(withStorage.status.storage).toEqual({ configured: true });
    expect(service.clearStorageKey(withStorage.document).status.storage).toEqual({
      configured: false,
    });
  });
});
