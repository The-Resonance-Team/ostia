import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { OCI_CORE_API_VERSION, OCI_CORE_HOST, ociGet } from '../oci-signature';
import { providerCompartment, requireCredentials } from '../credentials';
import { jsonResult, type FetchLike } from '../http';

/** The page size the instance list requests. */
const LIMIT = 100;

/** One instance as `GET /20160918/instances` returns it, trimmed to the fields the adapter reads. */
type Instance = {
  readonly id: string;
  readonly displayName?: string;
  readonly lifecycleState?: string;
  readonly shape?: string;
  readonly compartmentId?: string;
  readonly availabilityDomain?: string;
  readonly faultDomain?: string;
  readonly timeCreated?: string;
};

export type OracleCloudComputeOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
  /** Injectable clock for the request signature; defaults to now. */
  readonly date?: Date;
};

/**
 * Compute instances in one OCI compartment (Capability `compute`).
 *
 * Credentials: `oracleOcid` (the tenancy, used as the compartment),
 * `oraclePrivateKey`, `oracleUserOcid`, `oracleFingerprint` and
 * `oracleRegion`; region falls back to `ORACLE_REGION`, the same environment
 * rule the Credential store applies to every field.
 * Endpoint: `GET /20160918/instances?compartmentId=...&limit=100` against
 * `https://iaas.{region}.oraclecloud.com`, signed with the OCI HTTP Signature
 * (version 1, RSA-SHA256). Pagination follows the `opc-next-page` header.
 * Headroom is `'unknown'`: the instance list reports no service-limit usage.
 * https://docs.oracle.com/iaas/api/#/en/iaas/20160918/Instance/ListInstances
 */
export class OracleCloudComputeAdapter implements CapabilityAdapter {
  readonly provider = 'oracle-cloud' as const;
  readonly capability = 'compute' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;
  private readonly date?: Date;

  constructor({ credentials, fetch: fetchImpl, date }: OracleCloudComputeOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.date = date;
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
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

    const resources: InventoryResource[] = [];
    const seenPages = new Set<string>();
    let nextPage: string | undefined;
    do {
      const url = new URL(`${OCI_CORE_HOST(region)}/${OCI_CORE_API_VERSION}/instances`);
      url.searchParams.set(
        'compartmentId',
        providerCompartment(values, oracleOcid, 'ORACLE_COMPARTMENT_OCID'),
      );
      url.searchParams.set('limit', String(LIMIT));
      if (nextPage !== undefined) url.searchParams.set('page', nextPage);

      const response = await ociGet(this.fetchImpl, url.toString(), credentials, this.date);
      const instances = await jsonResult<readonly Instance[]>(
        response,
        'Oracle Cloud instance list',
      );
      resources.push(
        ...instances.map((instance) => ({
          id: instance.id,
          kind: 'compute-instance',
          name: instance.displayName ?? instance.id,
          ...inventoryMetadata({
            Status: instance.lifecycleState,
            Shape: instance.shape,
            'Compartment ID': instance.compartmentId,
            'Availability domain': instance.availabilityDomain,
            'Fault domain': instance.faultDomain,
            Created: instance.timeCreated,
          }),
        })),
      );

      nextPage = response.headers.get('opc-next-page') ?? undefined;
      if (nextPage !== undefined && seenPages.has(nextPage)) break;
      if (nextPage !== undefined) seenPages.add(nextPage);
    } while (nextPage !== undefined);

    return { resources, headroom: 'unknown' };
  }
}
