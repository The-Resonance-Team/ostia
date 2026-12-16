import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
  ProvisionInput,
  ProvisionResult,
} from '../../providers/capability-adapter';
import { OCI_CORE_API_VERSION, OCI_CORE_HOST, ociGet, ociRequest } from '../oci-signature';
import { providerCompartment, requireCredentials } from '../credentials';
import { jsonResult, ProviderHttpError, type FetchLike } from '../http';

/** The page size the bucket list requests. */
const LIMIT = 1000;

/** The Object Storage host: the SDK's `https://objectstorage.{region}.{secondLevelDomain}`. */
export const OCI_OBJECT_STORAGE_HOST = (region: string) =>
  `https://objectstorage.${region}.oraclecloud.com`;

/** Fields shared by the block and boot volume lists and their backup lists. */
type VolumeSummary = {
  readonly id: string;
  readonly displayName?: string;
  readonly lifecycleState?: string;
  readonly compartmentId?: string;
  readonly availabilityDomain?: string;
  readonly sizeInGBs?: number;
};

/** One bucket as `GET /n/{namespace}/b` returns it, trimmed to the fields the adapter reads. */
type BucketSummary = {
  readonly name: string;
  readonly namespace?: string;
  readonly compartmentId?: string;
  readonly etag?: string;
  readonly timeCreated?: string;
};

export type OracleCloudStorageOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
  /** Injectable clock for the request signature; defaults to now. */
  readonly date?: Date;
};

/**
 * Object Storage buckets of one OCI tenancy (Capability `storage`).
 *
 * Credentials: `oracleOcid` (the tenancy, used as the compartment),
 * `oraclePrivateKey`, `oracleUserOcid`, `oracleFingerprint` and
 * `oracleRegion`; region falls back to `ORACLE_REGION`, the same environment
 * rule the Credential store applies to every field.
 * Endpoints against `https://objectstorage.{region}.oraclecloud.com`, signed
 * with the OCI HTTP Signature (version 1, RSA-SHA256):
 * - `GET /n` - the tenancy's Object Storage namespace (a JSON string);
 * - `GET /n/{namespace}/b?compartmentId=...&limit=1000` - the buckets,
 *   paginated with the `opc-next-page` header - kind `object-storage-bucket`.
 * The Always Free 20 GB is one pool shared by the standard, infrequent
 * access and archive tiers, so the tier is an upload choice per object, not
 * an inventory item.
 * Block Storage against `https://iaas.{region}.oraclecloud.com`:
 * - `GET /20160918/volumes` and `GET /20160918/bootVolumes` - active volumes;
 * - `GET /20160918/volumeBackups?compartmentId=...&limit=100` - kind `volume-backup`;
 * - `GET /20160918/bootVolumeBackups?compartmentId=...&limit=100` - kind
 *   `boot-volume-backup`. Always Free includes 5 backups.
 * Headroom is `'unknown'`: none of the lists reports service-limit usage.
 * https://docs.oracle.com/iaas/api/#/en/objectstorage/20160918/Namespace/GetNamespace
 * https://docs.oracle.com/iaas/api/#/en/objectstorage/20160918/Bucket/ListBuckets
 * https://docs.oracle.com/iaas/api/#/en/iaas/20160918/VolumeBackup/ListVolumeBackups
 */
export class OracleCloudStorageAdapter implements CapabilityAdapter {
  readonly provider = 'oracle-cloud' as const;
  readonly capability = 'storage' as const;
  readonly provisionKinds = [
    { kind: 'object-storage-bucket', inventoryKind: 'object-storage-bucket' },
  ];

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;
  private readonly date?: Date;

  constructor({ credentials, fetch: fetchImpl, date }: OracleCloudStorageOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.date = date;
  }

  private config(account?: AccountName) {
    const values = this.credentials.get(this.capability, account);
    const { oracleOcid, oraclePrivateKey } = requireCredentials(
      values,
      this.provider,
      this.capability,
      ['oracleOcid', 'oraclePrivateKey'],
    );
    const region = values.oracleRegion ?? process.env.ORACLE_REGION;
    if (region === undefined || region === '') {
      throw new Error(
        `${this.provider} is not configured for "${this.capability}": missing oracleRegion`,
      );
    }
    const credentials = {
      oracleOcid,
      oracleUserOcid: values.oracleUserOcid ?? process.env.ORACLE_USER_OCID,
      oracleFingerprint: values.oracleFingerprint ?? process.env.ORACLE_FINGERPRINT,
      oraclePrivateKey,
      oracleRegion: region,
    };
    if (!/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/.test(region))
      throw new Error('Invalid Oracle Cloud region');
    return {
      credentials,
      region,
      compartment: providerCompartment(values, oracleOcid, 'ORACLE_COMPARTMENT_OCID'),
    };
  }

  private async bucketEndpoint(region: string, credentials: Parameters<typeof ociGet>[2]) {
    const host = OCI_OBJECT_STORAGE_HOST(region);
    const response = await ociGet(this.fetchImpl, `${host}/n`, credentials, this.date);
    const namespace = await jsonResult<string>(response, 'Oracle Cloud namespace read');
    return `${host}/n/${encodeURIComponent(namespace)}/b`;
  }

  async provision(input: ProvisionInput, account?: AccountName): Promise<ProvisionResult> {
    if (input.kind !== 'object-storage-bucket' || !/^[a-zA-Z0-9._-]{1,256}$/.test(input.name))
      throw new Error('Invalid Oracle Object Storage bucket name');
    const { credentials, compartment, region } = this.config(account);
    const endpoint = await this.bucketEndpoint(region, credentials);
    const name = input.name;
    if (name === '.' || name === '..') throw new Error('Invalid Oracle Object Storage bucket name');
    if (input.action === 'create') {
      const response = await ociRequest(this.fetchImpl, {
        url: new URL(endpoint),
        method: 'POST',
        credentials,
        date: this.date,
        body: JSON.stringify({
          compartmentId: compartment,
          name,
          publicAccessType: 'NoPublicAccess',
          storageTier: 'Standard',
        }),
      });
      const result = await jsonResult<BucketSummary>(response, 'Oracle Cloud create bucket');
      if (result.name !== name) throw new Error('Oracle Cloud did not confirm the named bucket');
    } else {
      const target = new URL(`${endpoint}/${encodeURIComponent(name)}`);
      const response = await ociGet(this.fetchImpl, target.href, credentials, this.date);
      if (response.status !== 404) {
        const bucket = await jsonResult<BucketSummary>(
          response,
          'Oracle Cloud check bucket ownership',
        );
        const etag = response.headers.get('etag');
        if (bucket.compartmentId !== compartment || !etag)
          throw new Error('OCI did not confirm ownership of this bucket');
        const deleted = await ociRequest(
          (url, init) =>
            this.fetchImpl(url, {
              ...init,
              headers: { ...init?.headers, 'if-match': etag },
            }),
          { url: target, method: 'DELETE', credentials, date: this.date },
        );
        if (!deleted.ok && deleted.status !== 404)
          throw new ProviderHttpError('Oracle Cloud could not delete the bucket', deleted.status);
      }
    }
    return { action: input.action, kind: input.kind, resourceId: name, name };
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { credentials, compartment, region } = this.config(account);
    const endpoint = await this.bucketEndpoint(region, credentials);
    const resources: InventoryResource[] = [];
    const seenPages = new Set<string>();
    let nextPage: string | undefined;
    do {
      const url = new URL(endpoint);
      url.searchParams.set('compartmentId', compartment);
      url.searchParams.set('limit', String(LIMIT));
      if (nextPage !== undefined) url.searchParams.set('page', nextPage);

      const response = await ociGet(this.fetchImpl, url.toString(), credentials, this.date);
      const buckets = await jsonResult<readonly BucketSummary[]>(
        response,
        'Oracle Cloud bucket list',
      );
      resources.push(
        ...buckets.map((bucket) => ({
          id: bucket.name,
          kind: 'object-storage-bucket',
          name: bucket.name,
          ...inventoryMetadata({
            Namespace: bucket.namespace,
            'Compartment ID': bucket.compartmentId,
            ETag: bucket.etag,
            Created: bucket.timeCreated,
          }),
        })),
      );

      nextPage = response.headers.get('opc-next-page') ?? undefined;
      if (nextPage !== undefined && seenPages.has(nextPage)) break;
      if (nextPage !== undefined) seenPages.add(nextPage);
    } while (nextPage !== undefined);

    const warnings: string[] = [];
    for (const [path, kind, label] of [
      ['volumes', 'volume', 'block volumes'],
      ['bootVolumes', 'boot-volume', 'boot volumes'],
      ['volumeBackups', 'volume-backup', 'block volume backups'],
      ['bootVolumeBackups', 'boot-volume-backup', 'boot volume backups'],
    ] as const) {
      const volumes = await this.listCorePages<VolumeSummary>(
        `${OCI_CORE_HOST(region)}/${OCI_CORE_API_VERSION}/${path}`,
        credentials,
        compartment,
        `Oracle Cloud ${kind} list`,
      ).catch(() => {
        warnings.push(`Could not read OCI ${label}. Check access or try again.`);
        return [];
      });
      resources.push(
        ...volumes.map((volume) => ({
          id: volume.id,
          kind,
          name: volume.displayName ?? volume.id,
          ...inventoryMetadata({
            Status: volume.lifecycleState,
            'Compartment ID': volume.compartmentId,
            'Availability domain': volume.availabilityDomain,
            'Size (GB)': volume.sizeInGBs,
          }),
        })),
      );
    }

    return { resources, headroom: 'unknown', ...(warnings.length && { warnings }) };
  }

  /** Every page of one Core list endpoint, keyed by the tenancy as compartment. */
  private async listCorePages<T>(
    endpoint: string,
    credentials: Parameters<typeof ociGet>[2],
    compartment: string,
    operation: string,
  ): Promise<readonly T[]> {
    const items: T[] = [];
    const seenPages = new Set<string>();
    let nextPage: string | undefined;
    do {
      const url = new URL(endpoint);
      url.searchParams.set('compartmentId', compartment);
      url.searchParams.set('limit', '100');
      if (nextPage !== undefined) url.searchParams.set('page', nextPage);

      const response = await ociGet(this.fetchImpl, url.toString(), credentials, this.date);
      items.push(...(await jsonResult<readonly T[]>(response, operation)));

      nextPage = response.headers.get('opc-next-page') ?? undefined;
      if (nextPage !== undefined && seenPages.has(nextPage)) break;
      if (nextPage !== undefined) seenPages.add(nextPage);
    } while (nextPage !== undefined);
    return items;
  }
}
