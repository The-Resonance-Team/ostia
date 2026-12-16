import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SupabaseEdgeFunctionsAdapter } from '../../src/capabilities/compute/supabase-edge-functions.adapter';
import { SupabaseDatabaseAdapter } from '../../src/capabilities/database/supabase.adapter';
import { SupabaseBucketsStorageAdapter } from '../../src/capabilities/storage/supabase-buckets.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import { fakeSupabase } from '../support/fakes/supabase';

// Two accounts of one Provider: each must see only its own projects.
const credentials = tableCredentials({
  default: {
    supabaseAccessToken: 'sbp-token-default',
    supabaseProjectRef: 'abcdefghijklmnopqrst',
  },
  work: {
    supabaseAccessToken: 'sbp-token-work',
    supabaseProjectRef: 'zyxwvutsrqponmlkjihg',
  },
});

describe('Supabase contract (project inventory)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeSupabase());
  });

  afterAll(() => {
    fake.stop();
  });

  const inventory = () => new SupabaseDatabaseAdapter({ credentials, fetch: fake.fetch });

  test.each(['default', 'work'])('account %s lists its own projects', async (account) => {
    const report = await inventory().inventory(account);

    expect(report.headroom).toBe('unknown');
    expect(report.resources.map((resource) => resource.kind)).toEqual(
      report.resources.map(() => 'supabase-project'),
    );
    expect(report.resources.map((resource) => resource.name)).toContain(`app-${account}`);
    const other = account === 'default' ? 'work' : 'default';
    expect(report.resources.map((resource) => resource.name)).not.toContain(`app-${other}`);
  });

  test('a wrong token is a 401, not an empty list', async () => {
    const bad = tableCredentials({
      default: { supabaseAccessToken: 'nope', supabaseProjectRef: 'abcdefghijklmnopqrst' },
    });
    const adapter = new SupabaseDatabaseAdapter({ credentials: bad, fetch: fake.fetch });
    await expect(adapter.inventory()).rejects.toThrow(/401|Unauthorized/u);
  });
});

describe('Supabase contract (storage buckets and edge functions)', () => {
  let fake: FakeServer;

  beforeAll(() => {
    fake = serveFake(fakeSupabase());
  });

  afterAll(() => {
    fake.stop();
  });

  test.each(['default', 'work'])(
    'account %s lists the buckets of its own project',
    async (account) => {
      const adapter = new SupabaseBucketsStorageAdapter({ credentials, fetch: fake.fetch });
      const report = await adapter.inventory(account);

      expect(report.headroom).toBe('unknown');
      expect(report.resources.map((resource) => resource.kind)).toEqual(
        report.resources.map(() => 'storage-bucket'),
      );
      if (account === 'default') {
        expect(report.resources.map((resource) => resource.name).sort()).toEqual([
          'avatars',
          'documents',
        ]);
      } else {
        expect(report.resources.map((resource) => resource.name)).toEqual(['assets']);
      }
    },
  );

  test.each(['default', 'work'])(
    'account %s lists the functions of its own project',
    async (account) => {
      const adapter = new SupabaseEdgeFunctionsAdapter({ credentials, fetch: fake.fetch });
      const report = await adapter.inventory(account);

      expect(report.headroom).toBe('unknown');
      expect(report.resources.map((resource) => resource.kind)).toEqual(
        report.resources.map(() => 'edge-function'),
      );
      if (account === 'default') {
        expect(report.resources.map((resource) => resource.name)).toEqual(['hello-world']);
      } else {
        expect(report.resources.map((resource) => resource.name)).toEqual(['stripe-webhook']);
      }
    },
  );

  test('the project-scoped surfaces 401 on a bad token too', async () => {
    const bad = tableCredentials({
      default: { supabaseAccessToken: 'nope', supabaseProjectRef: 'abcdefghijklmnopqrst' },
    });
    await expect(
      new SupabaseBucketsStorageAdapter({ credentials: bad, fetch: fake.fetch }).inventory(),
    ).rejects.toThrow(/401|Unauthorized/u);
    await expect(
      new SupabaseEdgeFunctionsAdapter({ credentials: bad, fetch: fake.fetch }).inventory(),
    ).rejects.toThrow(/401|Unauthorized/u);
  });
});
