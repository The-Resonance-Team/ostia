import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import type { OracleSigningMaterial } from './account';
import { discoverOracleScope, discoverOracleTopics } from './discovery';
import type { OracleCloudFetch } from './http';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TENANCY = 'ocid1.tenancy.oc1..fixture';
const COMPARTMENT = 'ocid1.compartment.oc1..fixture';

const signing: OracleSigningMaterial = {
  tenancy: TENANCY,
  user: 'ocid1.user.oc1..fixture',
  fingerprint: `${'aa:'.repeat(15)}aa`,
  privateKey,
  region: 'ap-singapore-1',
};

function routed(routes: Record<string, () => Response>): OracleCloudFetch {
  return async (input) => {
    const path = new URL(input).pathname;
    for (const [key, answer] of Object.entries(routes)) if (path.endsWith(key)) return answer();
    return new Response('{}', { status: 404 });
  };
}

describe('Oracle Cloud discovery', () => {
  test('a denied compartment list keeps the regions and warns', async () => {
    const result = await discoverOracleScope(signing, {
      fetch: routed({
        regionSubscriptions: () =>
          new Response(
            JSON.stringify({
              items: [
                { regionName: 'ap-singapore-1', isHomeRegion: true, status: 'READY' },
                { regionName: 'us-ashburn-1', status: 'READY' },
              ],
            }),
          ),
        compartments: () => new Response(JSON.stringify({ message: 'denied' }), { status: 403 }),
      }),
    });
    expect(result.regions).toEqual([
      { name: 'ap-singapore-1', home: true },
      { name: 'us-ashburn-1', home: false },
    ]);
    expect(result.compartments).toEqual([]);
    expect(result.warnings.join(' ')).toMatch(/accessible compartments/u);
    expect(result.warnings.join(' ')).toMatch(/forbidden|denied/u);
  });

  test('a denied region list keeps the compartments and warns', async () => {
    const result = await discoverOracleScope(signing, {
      fetch: routed({
        regionSubscriptions: () =>
          new Response(JSON.stringify({ message: 'denied' }), { status: 401 }),
        compartments: () =>
          new Response(JSON.stringify({ items: [{ id: COMPARTMENT, name: 'Apps' }] })),
      }),
    });
    expect(result.regions).toEqual([]);
    expect(result.compartments).toEqual([{ id: COMPARTMENT, name: 'Apps' }]);
    expect(result.warnings.join(' ')).toMatch(/subscribed regions/u);
    expect(result.warnings.join(' ')).toMatch(/unauthorized|denied/u);
  });

  test('a malformed region entry is dropped, not invented', async () => {
    const result = await discoverOracleScope(signing, {
      fetch: routed({
        regionSubscriptions: () =>
          new Response(
            JSON.stringify({
              items: [
                { regionName: 'not a region', status: 'READY' },
                { regionName: 'ap-singapore-1', status: 'READY' },
              ],
            }),
          ),
        compartments: () =>
          new Response(JSON.stringify({ items: [{ id: COMPARTMENT, name: 'Apps' }] })),
      }),
    });
    expect(result.regions.map(({ name }) => name)).toEqual(['ap-singapore-1']);
    expect(result.compartments).toEqual([{ id: COMPARTMENT, name: 'Apps' }]);
    expect(result.warnings).toEqual([]);
  });

  test('a denied topic list is a warning, never an empty success', async () => {
    const result = await discoverOracleTopics(signing, TENANCY, {
      fetch: routed({
        topics: () => new Response(JSON.stringify({ message: 'denied' }), { status: 403 }),
      }),
    });
    expect(result.topics).toEqual([]);
    expect(result.warnings[0]).toMatch(/Could not list OCI Notifications topics/u);
  });

  test('topics keep only active entries with a topic id', async () => {
    const result = await discoverOracleTopics(signing, TENANCY, {
      fetch: routed({
        topics: () =>
          new Response(
            JSON.stringify({
              items: [
                { topicId: 'ocid1.onstopic.oc1..one', name: 'Release', lifecycleState: 'ACTIVE' },
                { topicId: 'ocid1.onstopic.oc1..two', lifecycleState: 'DELETED' },
                { name: 'No id' },
              ],
            }),
          ),
      }),
    });
    expect(result.topics).toEqual([{ id: 'ocid1.onstopic.oc1..one', name: 'Release' }]);
    expect(result.warnings).toEqual([]);
  });
});
