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

/** The page size the list requests use. */
const LIMIT = 100;

/** The Load Balancer control-plane API version segment. */
export const OCI_LOAD_BALANCER_API_VERSION = '20170115';

/** The Network Load Balancer API version segment. */
export const OCI_NETWORK_LOAD_BALANCER_API_VERSION = '20200501';

/** The Network Load Balancer host: the SDK's `network-load-balancer-api` endpoint. */
export const OCI_NETWORK_LOAD_BALANCER_HOST = (region: string) =>
  `https://network-load-balancer-api.${region}.oci.oraclecloud.com`;

/** The Bastion host: the SDK's `https://bastion.{region}.oci.oraclecloud.com`. */
export const OCI_BASTION_HOST = (region: string) => `https://bastion.${region}.oci.oraclecloud.com`;

/** The Bastion API version segment. */
export const OCI_BASTION_API_VERSION = '20210331';

/** One VCN as `GET /20160918/vcns` returns it, trimmed to the fields the adapter reads. */
type Vcn = {
  readonly id: string;
  readonly displayName?: string;
  readonly lifecycleState?: string;
  readonly cidrBlocks?: readonly string[];
  readonly compartmentId?: string;
};

/** One Load Balancer as `GET /20170115/loadBalancers` returns it, trimmed. */
type LoadBalancer = {
  readonly id: string;
  readonly displayName?: string;
  readonly lifecycleState?: string;
  readonly compartmentId?: string;
};

/** One Network Load Balancer as the collection returns it, trimmed. */
type NetworkLoadBalancer = {
  readonly id: string;
  readonly displayName?: string;
  readonly lifecycleState?: string;
  readonly compartmentId?: string;
};

/** One Bastion as the collection returns it, trimmed. */
type Bastion = {
  readonly id: string;
  readonly name?: string;
  readonly lifecycleState?: string;
  readonly compartmentId?: string;
};

/** One IPSec connection as `GET /20160918/ipsecConnections` returns it, trimmed. */
type IpsecConnection = {
  readonly id: string;
  readonly displayName?: string;
  readonly lifecycleState?: string;
  readonly compartmentId?: string;
};

/** Unwrap an OCI list answer: some services return an array, others an `{ items }` collection. */
function readItems<T>(body: unknown): readonly T[] {
  if (Array.isArray(body)) return body as readonly T[];
  const page = body as { readonly items?: readonly T[] };
  return page.items ?? [];
}

export type OracleCloudNetworkOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
  /** Injectable clock for the request signature; defaults to now. */
  readonly date?: Date;
};

/**
 * VCNs, Load Balancers and Network Load Balancers in one OCI compartment
 * (Capability `network`).
 *
 * Credentials: `oracleOcid` (the tenancy, used as the compartment) and
 * `oraclePrivateKey`; `oracleUserOcid` and `oracleFingerprint` are part of
 * the signature key id when present, and `oracleRegion` picks the endpoint
 * (falling back to `ORACLE_REGION`, the same environment rule the Credential
 * store applies to every field).
 * Endpoints, all signed with the OCI HTTP Signature (version 1, RSA-SHA256)
 * and paginated with the `opc-next-page` header:
 * - `GET /20160918/vcns?compartmentId=...&limit=100` against
 *   `https://iaas.{region}.oraclecloud.com` - kind `vcn`;
 * - `GET /20170115/loadBalancers?compartmentId=...&limit=100` against the
 *   same host - kind `load-balancer`;
 * - `GET /20200501/networkLoadBalancers?compartmentId=...&limit=100` against
 *   `https://network-load-balancer-api.{region}.oci.oraclecloud.com` - kind
 *   `network-load-balancer`;
 * - `GET /20160918/ipsecConnections?compartmentId=...&limit=100` against the
 *   Core host - kind `ipsec-connection`;
 * - `GET /20210331/bastions?compartmentId=...&limit=100` against
 *   `https://bastion.{region}.oci.oraclecloud.com` - kind `bastion`.
 * Headroom is `'unknown'`: none of the lists reports service-limit usage.
 * https://docs.oracle.com/iaas/api/#/en/iaas/20160918/Vcn/ListVcns
 * https://docs.oracle.com/iaas/api/#/en/loadbalancer/20170115/LoadBalancer/ListLoadBalancers
 * https://docs.oracle.com/iaas/api/#/en/networkloadbalancer/20200501/NetworkLoadBalancer/ListNetworkLoadBalancers
 */
export class OracleCloudNetworkAdapter implements CapabilityAdapter {
  readonly provider = 'oracle-cloud' as const;
  readonly capability = 'network' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;
  private readonly date?: Date;

  constructor({ credentials, fetch: fetchImpl, date }: OracleCloudNetworkOptions) {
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
    // The signature's key id and endpoint need fields the Credential adapter
    // does not always yield for this Capability; each falls back to the
    // environment variable named after it, as the Credential store does.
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

    const compartment = providerCompartment(values, oracleOcid, 'ORACLE_COMPARTMENT_OCID');
    const vcns = await this.listPages<Vcn>(
      `${OCI_CORE_HOST(region)}/${OCI_CORE_API_VERSION}/vcns`,
      credentials,
      compartment,
      'Oracle Cloud VCN list',
    );
    const loadBalancers = await this.listPages<LoadBalancer>(
      `${OCI_CORE_HOST(region)}/${OCI_LOAD_BALANCER_API_VERSION}/loadBalancers`,
      credentials,
      compartment,
      'Oracle Cloud Load Balancer list',
    );
    const networkLoadBalancers = await this.listPages<NetworkLoadBalancer>(
      `${OCI_NETWORK_LOAD_BALANCER_HOST(region)}/${OCI_NETWORK_LOAD_BALANCER_API_VERSION}/networkLoadBalancers`,
      credentials,
      compartment,
      'Oracle Cloud Network Load Balancer list',
    );
    const ipsecConnections = await this.listPages<IpsecConnection>(
      `${OCI_CORE_HOST(region)}/${OCI_CORE_API_VERSION}/ipsecConnections`,
      credentials,
      compartment,
      'Oracle Cloud IPSec connection list',
    );
    const bastions = await this.listPages<Bastion>(
      `${OCI_BASTION_HOST(region)}/${OCI_BASTION_API_VERSION}/bastions`,
      credentials,
      compartment,
      'Oracle Cloud Bastion list',
    );

    const resources: InventoryResource[] = [
      ...vcns.map((vcn) => ({
        id: vcn.id,
        kind: 'vcn',
        name: vcn.displayName ?? vcn.id,
        ...inventoryMetadata({
          Status: vcn.lifecycleState,
          'CIDR blocks': vcn.cidrBlocks,
          'Compartment ID': vcn.compartmentId,
        }),
      })),
      ...loadBalancers.map((lb) => ({
        id: lb.id,
        kind: 'load-balancer',
        name: lb.displayName ?? lb.id,
        ...inventoryMetadata({ Status: lb.lifecycleState, 'Compartment ID': lb.compartmentId }),
      })),
      ...networkLoadBalancers.map((nlb) => ({
        id: nlb.id,
        kind: 'network-load-balancer',
        name: nlb.displayName ?? nlb.id,
        ...inventoryMetadata({ Status: nlb.lifecycleState, 'Compartment ID': nlb.compartmentId }),
      })),
      ...ipsecConnections.map((connection) => ({
        id: connection.id,
        kind: 'ipsec-connection',
        name: connection.displayName ?? connection.id,
        ...inventoryMetadata({
          Status: connection.lifecycleState,
          'Compartment ID': connection.compartmentId,
        }),
      })),
      ...bastions.map((bastion) => ({
        id: bastion.id,
        kind: 'bastion',
        name: bastion.name ?? bastion.id,
        ...inventoryMetadata({
          Status: bastion.lifecycleState,
          'Compartment ID': bastion.compartmentId,
        }),
      })),
    ];
    return { resources, headroom: 'unknown' };
  }

  /** Every page of one OCI list endpoint, keyed by the tenancy as compartment. */
  private async listPages<T>(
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
      url.searchParams.set('limit', String(LIMIT));
      if (nextPage !== undefined) url.searchParams.set('page', nextPage);

      const response = await ociGet(this.fetchImpl, url.toString(), credentials, this.date);
      items.push(...readItems<T>(await jsonResult<unknown>(response, operation)));

      nextPage = response.headers.get('opc-next-page') ?? undefined;
      if (nextPage !== undefined && seenPages.has(nextPage)) break;
      if (nextPage !== undefined) seenPages.add(nextPage);
    } while (nextPage !== undefined);
    return items;
  }
}
