import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  ATLAS_CLUSTERS_ACCEPT,
  ATLAS_GROUPS_ACCEPT,
  AtlasDatabaseAdapter,
} from '../../src/capabilities/database/mongodb-atlas.adapter';
import { tableCredentials } from '../support/credentials';
import { serveEmulator, type EmulateServer } from '../support/emulate-server';

// Two Accounts of one Provider, each with its own Atlas API key pair.
const credentials = tableCredentials({
  default: {
    mongodbAtlasPublicKey: 'default-public',
    mongodbAtlasPrivateKey: 'default-private',
  },
  work: {
    mongodbAtlasPublicKey: 'work-public',
    mongodbAtlasPrivateKey: 'work-private',
  },
});

// Project0/Cluster0 are the emulator's defaults; these add one project and
// cluster per Account name.
const SEED = {
  mongoatlas: {
    projects: [{ name: 'Project-default' }, { name: 'Project-work' }],
    clusters: [
      { name: 'Cluster-default', project: 'Project-default' },
      { name: 'Cluster-work', project: 'Project-work' },
    ],
  },
};

describe('MongoDB Atlas contract (cluster inventory)', () => {
  let emulator: EmulateServer;

  beforeAll(async () => {
    emulator = await serveEmulator({
      service: 'mongoatlas',
      origins: ['https://cloud.mongodb.com'],
      seed: SEED,
    });
  });

  afterAll(async () => {
    await emulator.stop();
  });

  const inventory = (account?: 'default' | 'work') =>
    new AtlasDatabaseAdapter({ credentials, fetch: emulator.fetch }).inventory(account);

  test.each(['default', 'work'] as const)(
    'account %s lists the seeded clusters with the documented resource versions',
    async (account) => {
      const start = emulator.requests.length;
      const report = await inventory(account);
      expect(report.headroom).toBe('unknown');
      expect(report.resources.map((resource) => resource.name).sort()).toEqual(
        expect.arrayContaining(['Cluster0', 'Cluster-default', 'Cluster-work']),
      );

      const seen = emulator.requests.slice(start);
      const groups = seen.filter((request) => request.path.startsWith('/api/atlas/v2/groups?'));
      expect(groups).toHaveLength(1);
      expect(groups[0].accept).toBe(ATLAS_GROUPS_ACCEPT);
      const clusters = seen.filter((request) => request.path.includes('/clusters?'));
      // One request per project: the emulator's two extra projects plus Project0.
      expect(clusters).toHaveLength(3);
      for (const request of clusters) expect(request.accept).toBe(ATLAS_CLUSTERS_ACCEPT);

      // The emulator answers without a Digest challenge, so the adapter's
      // Credentials never reach the wire here: the unit fake covers Digest.
      for (const request of seen) expect(request.authorization).toBeNull();
    },
  );

  test('each Account reads its own Credentials', async () => {
    const before = emulator.requests.length;
    const adapter = new AtlasDatabaseAdapter({
      credentials: tableCredentials({
        default: { mongodbAtlasPublicKey: 'only-public' },
      }),
      fetch: emulator.fetch,
    });

    await expect(adapter.inventory()).rejects.toThrow(/missing mongodbAtlasPrivateKey/u);
    expect(emulator.requests.length).toBe(before);
  });
});
