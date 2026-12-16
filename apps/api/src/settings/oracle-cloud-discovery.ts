import { createPrivateKey } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { OracleScopeDiscovery, OracleSigningKey, OracleTopic } from '@ostia/contracts';
import { ociSignature, type OciFetchLike } from '../capabilities/oci-signature';
import { isRecord } from '../record';

const ocid = (kind: string) =>
  new RegExp(`^ocid1\\.${kind}\\.oc1\\.[a-z0-9.-]*\\.[a-z0-9]{1,400}$`, 'u');
const tenancyId = ocid('tenancy');
const userId = ocid('user');
const compartmentId = ocid('compartment');
const regionId = /^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/u;

export function readOracleKey(input: unknown): OracleSigningKey {
  const { oracleOcid, oracleUserOcid, oracleFingerprint, oraclePrivateKey, oracleRegion } =
    isRecord(input) ? input : {};
  if (
    typeof oracleOcid !== 'string' ||
    !tenancyId.test(oracleOcid) ||
    typeof oracleUserOcid !== 'string' ||
    !userId.test(oracleUserOcid) ||
    typeof oracleFingerprint !== 'string' ||
    !/^(?:[\da-f]{2}:){15}[\da-f]{2}$/iu.test(oracleFingerprint) ||
    typeof oracleRegion !== 'string' ||
    oracleRegion.length > 48 ||
    !regionId.test(oracleRegion) ||
    typeof oraclePrivateKey !== 'string' ||
    oraclePrivateKey.length > 16_384
  )
    throw new BadRequestException(
      'Enter a commercial OCI tenancy, user, fingerprint, private key and region.',
    );
  const pem = oraclePrivateKey.replace(/\\n/gu, '\n').trim();
  try {
    if (createPrivateKey(pem).asymmetricKeyType !== 'rsa') throw new Error();
  } catch {
    throw new BadRequestException('Enter an unencrypted RSA private key in PEM format.');
  }
  return { oracleOcid, oracleUserOcid, oracleFingerprint, oracleRegion, oraclePrivateKey: pem };
}

export function readOracleCompartment(value: unknown, tenancy: string): string {
  if (value === undefined || value === '' || value === tenancy) return tenancy;
  if (typeof value === 'string' && compartmentId.test(value)) return value;
  throw new BadRequestException('Enter a compartment OCID or select Tenancy root.');
}

async function list(url: URL, key: OracleSigningKey, fetchImpl: OciFetchLike) {
  const rows: Record<string, unknown>[] = [];
  const pages = new Set<string>();
  const signal = AbortSignal.timeout(10_000);
  while (true) {
    const response = await fetchImpl(url.toString(), {
      headers: ociSignature({ method: 'GET', url, credentials: key }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw new Error(`OCI returned HTTP ${response.status}`);
    const body: unknown = await response.json();
    const items = isRecord(body) ? body.items : body;
    if (!Array.isArray(items) || !items.every(isRecord)) throw new Error('Unexpected OCI response');
    rows.push(...items);
    const page = response.headers.get('opc-next-page');
    if (!page) return rows;
    if (pages.has(page) || pages.size >= 100) throw new Error('OCI pagination limit reached');
    pages.add(page);
    url.searchParams.set('page', page);
  }
}

export async function discoverOracleScope(
  key: OracleSigningKey,
  fetchImpl = fetch as OciFetchLike,
): Promise<OracleScopeDiscovery> {
  const identity = `https://identity.${key.oracleRegion}.oraclecloud.com/20160918`;
  const compartmentUrl = new URL(`${identity}/compartments`);
  compartmentUrl.search = new URLSearchParams({
    compartmentId: key.oracleOcid,
    compartmentIdInSubtree: 'true',
    accessLevel: 'ACCESSIBLE',
    lifecycleState: 'ACTIVE',
  }).toString();
  const [regions, compartments] = await Promise.allSettled([
    list(new URL(`${identity}/tenancies/${key.oracleOcid}/regionSubscriptions`), key, fetchImpl),
    list(compartmentUrl, key, fetchImpl),
  ]);
  return {
    regions:
      regions.status === 'fulfilled'
        ? regions.value.flatMap(({ regionName, isHomeRegion, status }) =>
            typeof regionName === 'string' &&
            regionId.test(regionName) &&
            (status === 'READY' || status === undefined)
              ? [{ name: regionName, home: isHomeRegion === true }]
              : [],
          )
        : [],
    compartments:
      compartments.status === 'fulfilled'
        ? compartments.value.flatMap(({ id, name }) =>
            typeof id === 'string' && compartmentId.test(id)
              ? [{ id, name: typeof name === 'string' ? name : id }]
              : [],
          )
        : [],
    warnings: [
      ...(regions.status === 'rejected'
        ? ['Could not list subscribed regions. Enter a region ID manually.']
        : []),
      ...(compartments.status === 'rejected'
        ? ['Could not list accessible compartments. Enter a compartment OCID manually.']
        : []),
    ],
  };
}

export async function listOracleTopics(
  key: OracleSigningKey,
  compartment: string,
  fetchImpl = fetch as OciFetchLike,
): Promise<OracleTopic[]> {
  const url = new URL(
    `https://notification.${key.oracleRegion}.oci.oraclecloud.com/20181201/topics`,
  );
  url.searchParams.set('compartmentId', compartment);
  try {
    return (await list(url, key, fetchImpl)).flatMap(({ topicId, name, lifecycleState }) =>
      typeof topicId === 'string' && (lifecycleState === 'ACTIVE' || lifecycleState === undefined)
        ? [{ id: topicId, name: typeof name === 'string' ? name : topicId }]
        : [],
    );
  } catch (error) {
    const status =
      error instanceof Error && /^OCI returned HTTP \d{3}$/u.test(error.message)
        ? ` (${error.message})`
        : '';
    throw new BadRequestException(
      `Could not list OCI Notifications topics${status}. Enter a topic OCID manually.`,
    );
  }
}
