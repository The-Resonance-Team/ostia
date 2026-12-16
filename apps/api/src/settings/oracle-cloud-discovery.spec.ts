import { expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { discoverOracleScope, listOracleTopics, readOracleKey } from './oracle-cloud-discovery';

const input = {
  oracleOcid: 'ocid1.tenancy.oc1..fixture',
  oracleUserOcid: 'ocid1.user.oc1..fixture',
  oracleFingerprint: `${'aa:'.repeat(15)}aa`,
  oraclePrivateKey: generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString(),
  oracleRegion: 'ap-singapore-1',
};

test('OCI discovery signs the requested scope and preserves pages alongside denied options', async () => {
  const requests: URL[] = [];
  const result = await discoverOracleScope(readOracleKey(input), async (address, options) => {
    const url = new URL(address);
    requests.push(url);
    expect(new Headers(options?.headers).get('authorization')).toContain(
      `keyId="${input.oracleOcid}/${input.oracleUserOcid}/${input.oracleFingerprint}"`,
    );
    expect(options?.redirect).toBe('error');
    if (url.pathname.endsWith('/regionSubscriptions')) return new Response(null, { status: 403 });
    expect(url.searchParams.get('compartmentId')).toBe(input.oracleOcid);
    expect(url.searchParams.get('accessLevel')).toBe('ACCESSIBLE');
    expect(url.searchParams.get('compartmentIdInSubtree')).toBe('true');
    return url.searchParams.has('page')
      ? Response.json([{ id: 'ocid1.compartment.oc1..second', name: 'Second' }])
      : Response.json([{ id: 'ocid1.compartment.oc1..first', name: 'First' }], {
          headers: { 'opc-next-page': 'next+/=' },
        });
  });
  expect(result.regions).toEqual([]);
  expect(result.compartments.map(({ name }) => name)).toEqual(['First', 'Second']);
  expect(result.warnings).toHaveLength(1);
  expect(requests.at(-1)?.searchParams.get('page')).toBe('next+/=');
  expect(JSON.stringify(result)).not.toContain('PRIVATE KEY');
});

test('list topics uses the selected compartment and filters inactive topics', async () => {
  const compartment = 'ocid1.compartment.oc1..child';
  const result = await listOracleTopics(input, compartment, async (address) => {
    const url = new URL(address);
    expect(url.host).toBe('notification.ap-singapore-1.oci.oraclecloud.com');
    expect(url.pathname).toBe('/20181201/topics');
    expect(url.searchParams.get('compartmentId')).toBe(compartment);
    return Response.json({
      items: [
        { topicId: 'topic-1', name: 'Active', lifecycleState: 'ACTIVE' },
        { topicId: 'topic-2', name: 'Deleting', lifecycleState: 'DELETING' },
      ],
    });
  });
  expect(result).toEqual([{ id: 'topic-1', name: 'Active' }]);
});

test('OCI onboarding rejects invalid endpoint inputs and invalid signing keys', () => {
  expect(() => readOracleKey({ ...input, oracleRegion: 'ap-singapore-1.example.com' })).toThrow();
  expect(() => readOracleKey({ ...input, oraclePrivateKey: 'not a PEM' })).toThrow();
});
