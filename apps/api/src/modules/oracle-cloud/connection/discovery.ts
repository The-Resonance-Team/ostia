import type {
  OracleCloudTopicDiscovery,
  OracleCloudTopicSummary,
  OracleScopeDiscovery,
} from '@ostia/contracts';
import type { OracleSigningMaterial } from './account';
import { listOraclePages, settleOracleReads, type OracleCloudFetch } from './http';
import { isOracleCompartment, ORACLE_REGION_PATTERN } from './scope';

/** The Identity API version segment. */
export const OCI_IDENTITY_API_VERSION = '20160918';

/** The Notifications API version segment. */
export const OCI_NOTIFICATIONS_API_VERSION = '20181201';

export const OCI_IDENTITY_HOST = (region: string) => `https://identity.${region}.oraclecloud.com`;

export const OCI_NOTIFICATION_HOST = (region: string) =>
  `https://notification.${region}.oci.oraclecloud.com`;

export type OracleDiscoveryOptions = {
  readonly fetch?: OracleCloudFetch;
  readonly date?: Date;
  readonly timeoutMs?: number;
};

/** The signature fields of one signing principal. */
export function signatureOf(signing: OracleSigningMaterial) {
  return {
    oracleOcid: signing.tenancy,
    oracleUserOcid: signing.user,
    oracleFingerprint: signing.fingerprint,
    oraclePrivateKey: signing.privateKey,
    oracleRegion: signing.region,
  };
}

type ScopedRow = {
  readonly source: 'regions' | 'compartments';
  readonly row: Record<string, unknown>;
};

/**
 * Discover the regions and compartments one signing principal can see.
 *
 * The two lists are independent: when one is denied or times out the other is
 * still returned, with a warning naming what could not be listed. Nothing is
 * ever invented for a failed list.
 */
export async function discoverOracleScope(
  signing: OracleSigningMaterial,
  options: OracleDiscoveryOptions = {},
): Promise<OracleScopeDiscovery> {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const credentials = signatureOf(signing);
  const identity = `${OCI_IDENTITY_HOST(signing.region)}/${OCI_IDENTITY_API_VERSION}`;
  const compartments = new URL(`${identity}/compartments`);
  compartments.search = new URLSearchParams({
    compartmentId: signing.tenancy,
    compartmentIdInSubtree: 'true',
    accessLevel: 'ACCESSIBLE',
    lifecycleState: 'ACTIVE',
  }).toString();
  const common = {
    fetchImpl,
    credentials,
    ...(options.date === undefined ? {} : { date: options.date }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  };
  const partial = await settleOracleReads<ScopedRow>([
    {
      service: 'identity',
      label: 'subscribed regions',
      read: async () =>
        (
          await listOraclePages<Record<string, unknown>>({
            ...common,
            operation: 'Oracle Cloud region list',
            service: 'identity',
            url: `${identity}/tenancies/${signing.tenancy}/regionSubscriptions`,
          })
        ).items.map((row) => ({ source: 'regions' as const, row })),
    },
    {
      service: 'identity',
      label: 'accessible compartments',
      read: async () =>
        (
          await listOraclePages<Record<string, unknown>>({
            ...common,
            operation: 'Oracle Cloud compartment list',
            service: 'identity',
            url: compartments.toString(),
          })
        ).items.map((row) => ({ source: 'compartments' as const, row })),
    },
  ]);
  const regions = partial.items
    .filter(({ source }) => source === 'regions')
    .flatMap(({ row }) => {
      const name = row.regionName;
      if (
        typeof name !== 'string' ||
        !ORACLE_REGION_PATTERN.test(name) ||
        (row.status !== undefined && row.status !== 'READY')
      )
        return [];
      return [{ name, home: row.isHomeRegion === true }];
    });
  const compartmentsRead = partial.items
    .filter(({ source }) => source === 'compartments')
    .flatMap(({ row }) => {
      const id = row.id;
      if (!isOracleCompartment(id)) return [];
      return [{ id, name: typeof row.name === 'string' ? row.name : id }];
    });
  return {
    regions,
    compartments: compartmentsRead,
    warnings: partial.warnings,
  };
}

/**
 * The ONS topics of one compartment.
 *
 * A failed list is a warning, not an empty topic set: the caller can still
 * enter a topic OCID by hand, and a denial must not read as "no topics".
 */
export async function discoverOracleTopics(
  signing: OracleSigningMaterial,
  compartment: string,
  options: OracleDiscoveryOptions = {},
): Promise<OracleCloudTopicDiscovery> {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const url = new URL(
    `${OCI_NOTIFICATION_HOST(signing.region)}/${OCI_NOTIFICATIONS_API_VERSION}/topics`,
  );
  url.searchParams.set('compartmentId', compartment);
  try {
    const { items } = await listOraclePages<Record<string, unknown>>({
      fetchImpl,
      credentials: signatureOf(signing),
      operation: 'Oracle Cloud Notifications topic list',
      service: 'notifications',
      url: url.toString(),
      ...(options.date === undefined ? {} : { date: options.date }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
    const topics: OracleCloudTopicSummary[] = items.flatMap((row) => {
      const id = row.topicId;
      if (typeof id !== 'string' || id === '') return [];
      if (row.lifecycleState !== undefined && row.lifecycleState !== 'ACTIVE') return [];
      return [{ id, name: typeof row.name === 'string' ? row.name : id }];
    });
    return { topics, warnings: [] };
  } catch (error) {
    return {
      topics: [],
      warnings: [
        `Could not list OCI Notifications topics. ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }
}
