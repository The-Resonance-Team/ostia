import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
  ProvisionInput,
  ProvisionResult,
} from '../../providers/capability-adapter';
import type { OciSignatureCredentials } from '../oci-signature';
import { ociGet, ociRequest } from '../oci-signature';
import { providerCompartment, requireCredentials } from '../credentials';
import { errorMessage, jsonResult, ProviderHttpError, type FetchLike } from '../http';

/** The page size the OCI list requests. */
const LIMIT = 100;

/** The one resource kind this adapter provisions. */
export const NOSQL_TABLE_KIND = 'nosql-table';

/**
 * The limits of one free NoSQL table: on-demand capacity, so the read and
 * write units are ignored by the API and only actual I/O is billed, within
 * the Always Free allowance; 25 GB is the free storage per table.
 */
const NOSQL_TABLE_LIMITS = {
  capacityMode: 'ON_DEMAND',
  maxReadUnits: 0,
  maxWriteUnits: 0,
  maxStorageInGBs: 25,
} as const;

/** The default delay between two work request polls. */
const POLL_INTERVAL_MS = 2_000;

/** The default bound on waiting for one work request. */
const POLL_TIMEOUT_MS = 120_000;

/** The Autonomous Database host: the SDK's `https://database.{region}.{secondLevelDomain}`. */
export const OCI_DATABASE_HOST = (region: string) => `https://database.${region}.oraclecloud.com`;

/** The Autonomous Database API version segment. */
export const OCI_AUTONOMOUS_DATABASE_API_VERSION = '20160918';

/** The MySQL Database Service host: the SDK's `https://mysql.{region}.ocp.oraclecloud.com`. */
export const OCI_MYSQL_HOST = (region: string) => `https://mysql.${region}.ocp.oraclecloud.com`;

/** The MySQL Database Service API version segment. */
export const OCI_MYSQL_API_VERSION = '20190415';

/** The NoSQL Database host: the SDK's `https://nosql.{region}.{secondLevelDomain}`. */
export const OCI_NOSQL_HOST = (region: string) => `https://nosql.${region}.oci.oraclecloud.com`;

/** The NoSQL Database API version segment. */
export const OCI_NOSQL_API_VERSION = '20190828';

/** One Autonomous Database as `GET /20160918/autonomousDatabases` returns it, trimmed. */
type AutonomousDatabase = {
  readonly id: string;
  readonly displayName?: string;
  readonly dbName?: string;
  readonly lifecycleState?: string;
  readonly compartmentId?: string;
};

/** One MySQL DB system as `GET /20190415/dbSystems` returns it, trimmed. */
type MysqlDbSystem = {
  readonly id: string;
  readonly displayName?: string;
  readonly lifecycleState?: string;
  readonly compartmentId?: string;
};

/** One NoSQL table as `GET /20190828/tables` returns it, trimmed. */
type NosqlTable = {
  readonly id: string;
  readonly name?: string;
  readonly lifecycleState?: string;
  readonly compartmentId?: string;
};

/** The NoSQL list answer: the items are wrapped, unlike the other OCI lists. */
type NosqlTablePage = { readonly items?: readonly NosqlTable[] };

/** One NoSQL work request resource: the table the request acted on. */
type WorkRequestResource = {
  readonly entityType?: string;
  readonly actionType?: string;
  readonly identifier?: string;
};

/** One NoSQL work request as `GET /20190828/workRequests/{id}` returns it, trimmed. */
type WorkRequest = {
  readonly id?: string;
  readonly status?: string;
  readonly resources?: readonly WorkRequestResource[];
};

/** One error of a work request, as `GET /workRequests/{id}/errors` returns it. */
type WorkRequestError = { readonly code?: string; readonly message?: string };

/** The work request error list: its items are wrapped too. */
type WorkRequestErrorPage = { readonly items?: readonly WorkRequestError[] };

/** How provision waits for an asynchronous OCI work request. */
export type OracleCloudPollOptions = {
  /** Delay between two polls in milliseconds; defaults to 2000. */
  readonly intervalMs?: number;
  /** Bound on the whole wait in milliseconds; defaults to 120000. */
  readonly timeoutMs?: number;
  /** Injectable sleep for tests; defaults to a real timer. */
  readonly sleep?: (ms: number) => Promise<void>;
};

export type OracleCloudDatabaseOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
  /** Injectable clock for the request signature; defaults to now. */
  readonly date?: Date;
  /** Injectable polling behavior for provision's work requests. */
  readonly poll?: OracleCloudPollOptions;
};

/**
 * Autonomous Databases, MySQL DB systems and NoSQL tables in one OCI
 * compartment (Capability `database`), listed, created and destroyed.
 *
 * Credentials: `oracleOcid` (the tenancy, used as the compartment),
 * `oraclePrivateKey`, `oracleUserOcid`, `oracleFingerprint` and
 * `oracleRegion`; region falls back to `ORACLE_REGION`, the same environment
 * rule the Credential store applies to every field.
 * Endpoints, all signed with the OCI HTTP Signature (version 1, RSA-SHA256)
 * and paginated with the `opc-next-page` header:
 * - `GET /20160918/autonomousDatabases?compartmentId=...&limit=100` against
 *   `https://database.{region}.oraclecloud.com` - kind `autonomous-database`;
 * - `GET /20190415/dbSystems?compartmentId=...&limit=100` against
 *   `https://mysql.{region}.ocp.oraclecloud.com` - kind `mysql-db-system`;
 * - `GET /20190828/tables?compartmentId=...&limit=100` against
 *   `https://nosql.{region}.oci.oraclecloud.com` - kind `nosql-table`. Its
 *   items are wrapped in `{ "items": [...] }`.
 * Provision, kind `nosql-table` only:
 * - `POST /20190828/tables` with the name, compartment, generated DDL and
 *   table limits to create one;
 * - `DELETE /20190828/tables/{name}?compartmentId=...` to destroy exactly
 *   that table, never a wildcard;
 * - both answer a work request in `opc-work-request-id`, followed through
 *   `GET /workRequests/{id}` (errors from `/workRequests/{id}/errors`).
 * Headroom is `'unknown'`: none of the lists reports service-limit usage.
 * https://docs.oracle.com/iaas/api/#/en/database/20160918/AutonomousDatabase/ListAutonomousDatabases
 * https://docs.oracle.com/iaas/api/#/en/mysql/20190415/DbSystemSummary/ListDbSystems
 * https://docs.oracle.com/iaas/api/#/en/nosql-database/20190828/Table/ListTables
 * https://docs.oracle.com/iaas/api/#/en/nosql-database/20190828/Table/CreateTable
 * https://docs.oracle.com/iaas/api/#/en/nosql-database/20190828/Table/DeleteTable
 * https://docs.oracle.com/iaas/api/#/en/nosql-database/20190828/WorkRequest/GetWorkRequest
 */
export class OracleCloudDatabaseAdapter implements CapabilityAdapter {
  readonly provider = 'oracle-cloud' as const;
  readonly capability = 'database' as const;

  readonly provisionKinds = [{ kind: NOSQL_TABLE_KIND, inventoryKind: 'nosql-table' }];

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;
  private readonly date?: Date;
  private readonly pollIntervalMs: number;
  private readonly pollTimeoutMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor({ credentials, fetch: fetchImpl, date, poll }: OracleCloudDatabaseOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.date = date;
    this.pollIntervalMs = poll?.intervalMs ?? POLL_INTERVAL_MS;
    this.pollTimeoutMs = poll?.timeoutMs ?? POLL_TIMEOUT_MS;
    this.sleep = poll?.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { credentials, compartment, region } = this.connection(account);
    const autonomousDatabases = await this.listPages<AutonomousDatabase>(
      `${OCI_DATABASE_HOST(region)}/${OCI_AUTONOMOUS_DATABASE_API_VERSION}/autonomousDatabases`,
      credentials,
      compartment,
      'Oracle Cloud Autonomous Database list',
    );
    const mysqlDbSystems = await this.listPages<MysqlDbSystem>(
      `${OCI_MYSQL_HOST(region)}/${OCI_MYSQL_API_VERSION}/dbSystems`,
      credentials,
      compartment,
      'Oracle Cloud MySQL DB system list',
    );
    const nosqlTables = await this.listPages<NosqlTable>(
      `${OCI_NOSQL_HOST(region)}/${OCI_NOSQL_API_VERSION}/tables`,
      credentials,
      compartment,
      'Oracle Cloud NoSQL table list',
      (body) => (body as NosqlTablePage).items ?? [],
    );

    const resources: InventoryResource[] = [
      ...autonomousDatabases.map((database) => ({
        id: database.id,
        kind: 'autonomous-database',
        name: database.displayName ?? database.dbName ?? database.id,
        ...inventoryMetadata({
          Database: database.dbName,
          Status: database.lifecycleState,
          'Compartment ID': database.compartmentId,
        }),
      })),
      ...mysqlDbSystems.map((dbSystem) => ({
        id: dbSystem.id,
        kind: 'mysql-db-system',
        name: dbSystem.displayName ?? dbSystem.id,
        ...inventoryMetadata({
          Status: dbSystem.lifecycleState,
          'Compartment ID': dbSystem.compartmentId,
        }),
      })),
      ...nosqlTables.map((table) => ({
        id: table.id,
        kind: 'nosql-table',
        name: table.name ?? table.id,
        ...inventoryMetadata({
          Status: table.lifecycleState,
          'Compartment ID': table.compartmentId,
        }),
      })),
    ];
    return { resources, headroom: 'unknown' };
  }

  /**
   * Creates or destroys one NoSQL table (kind `nosql-table`).
   *
   * Create signs `POST /20190828/tables` with the table name, its compartment
   * and a generated DDL statement; destroy signs
   * `DELETE /20190828/tables/{name}?compartmentId=...`, naming the exact
   * table and never a wildcard. Both answer 202 with a work request, which is
   * followed until SUCCEEDED. Any other kind is refused by name.
   */
  async provision(input: ProvisionInput, account?: AccountName): Promise<ProvisionResult> {
    if (input.kind !== NOSQL_TABLE_KIND) {
      throw new Error(
        `"${input.kind}" cannot be provisioned: only ${NOSQL_TABLE_KIND} is supported`,
      );
    }
    const name = tableName(input.name);
    const { credentials, compartment, region } = this.connection(account);
    const root = `${OCI_NOSQL_HOST(region)}/${OCI_NOSQL_API_VERSION}`;

    if (input.action === 'destroy') {
      const response = await ociRequest(this.fetchImpl, {
        method: 'DELETE',
        url: new URL(
          `${root}/tables/${encodeURIComponent(name)}?compartmentId=${encodeURIComponent(compartment)}`,
        ),
        credentials,
        date: this.date,
      });
      const workRequestId = await this.accepted(response, 'Oracle Cloud NoSQL table delete');
      await this.follow(root, workRequestId, credentials, 'Oracle Cloud NoSQL table delete');
      return { kind: input.kind, name, action: 'destroy' };
    }

    const body = JSON.stringify({
      name,
      compartmentId: compartment,
      ddlStatement: `CREATE TABLE ${name} (id STRING, PRIMARY KEY(id))`,
      tableLimits: NOSQL_TABLE_LIMITS,
    });
    const response = await ociRequest(this.fetchImpl, {
      method: 'POST',
      url: new URL(`${root}/tables`),
      credentials,
      body,
      date: this.date,
    });
    const workRequestId = await this.accepted(response, 'Oracle Cloud NoSQL table create');
    const workRequest = await this.follow(
      root,
      workRequestId,
      credentials,
      'Oracle Cloud NoSQL table create',
    );
    const resourceId = workRequest.resources?.find(
      (resource) =>
        resource.actionType === 'CREATED' &&
        (resource.entityType ?? '').toLowerCase().includes('table'),
    )?.identifier;
    return {
      kind: input.kind,
      name,
      action: 'create',
      ...(resourceId === undefined ? {} : { resourceId }),
    };
  }

  /** The Credential fields, compartment and region one OCI call uses. */
  private connection(account?: AccountName): {
    credentials: OciSignatureCredentials;
    compartment: string;
    region: string;
  } {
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
    return {
      credentials: {
        oracleOcid,
        oracleUserOcid: values.oracleUserOcid ?? process.env.ORACLE_USER_OCID,
        oracleFingerprint: values.oracleFingerprint ?? process.env.ORACLE_FINGERPRINT,
        oraclePrivateKey,
        oracleRegion: region,
      },
      compartment: providerCompartment(values, oracleOcid, 'ORACLE_COMPARTMENT_OCID'),
      region,
    };
  }

  /**
   * Every page of one OCI list endpoint, keyed by the tenancy as compartment.
   *
   * `readItems` unwraps the answer: most OCI lists are a bare array, NoSQL
   * wraps its items in an object.
   */
  private async listPages<T>(
    endpoint: string,
    credentials: OciSignatureCredentials,
    compartment: string,
    operation: string,
    readItems: (body: unknown) => readonly T[] = (body) => body as readonly T[],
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
      items.push(...readItems(await jsonResult<unknown>(response, operation)));

      nextPage = response.headers.get('opc-next-page') ?? undefined;
      if (nextPage !== undefined && seenPages.has(nextPage)) break;
      if (nextPage !== undefined) seenPages.add(nextPage);
    } while (nextPage !== undefined);
    return items;
  }

  /**
   * The work request id of an accepted create or delete.
   *
   * OCI answers 202 with an empty body and the id in `opc-work-request-id`;
   * an error status is surfaced with the Provider's own message.
   */
  private async accepted(response: Response, operation: string): Promise<string> {
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => undefined);
      throw new ProviderHttpError(
        `${operation} failed with ${response.status} ${response.statusText}: ${errorMessage(body)}`,
        response.status,
      );
    }
    const workRequestId = response.headers.get('opc-work-request-id');
    if (workRequestId === null || workRequestId === '') {
      throw new Error(`${operation} failed: OCI returned no work request id`);
    }
    return workRequestId;
  }

  /**
   * Poll one work request until it is SUCCEEDED, bounded by the timeout.
   *
   * A FAILED or CANCELED request surfaces the work request's own error
   * messages from `GET /workRequests/{id}/errors`; an unknown status or a
   * timeout is an honest failure, never a silent success.
   */
  private async follow(
    root: string,
    workRequestId: string,
    credentials: OciSignatureCredentials,
    operation: string,
  ): Promise<WorkRequest> {
    const deadline = Date.now() + this.pollTimeoutMs;
    for (;;) {
      const response = await ociGet(
        this.fetchImpl,
        `${root}/workRequests/${encodeURIComponent(workRequestId)}`,
        credentials,
        this.date,
      );
      const workRequest = await jsonResult<WorkRequest>(response, `${operation} work request`);
      const status = workRequest.status;
      if (status === 'SUCCEEDED') return workRequest;
      if (status === 'FAILED' || status === 'CANCELED') {
        const reason = await this.workRequestError(root, workRequestId, credentials);
        throw new Error(
          `${operation} failed: work request ${workRequestId} ${status.toLowerCase()}` +
            (reason === undefined ? '' : `: ${reason}`),
        );
      }
      if (status !== 'ACCEPTED' && status !== 'IN_PROGRESS' && status !== 'CANCELING') {
        throw new Error(
          `${operation} failed: work request ${workRequestId} has unknown status "${status ?? ''}"`,
        );
      }
      if (Date.now() + this.pollIntervalMs > deadline) {
        throw new Error(
          `${operation} timed out after ${this.pollTimeoutMs}ms waiting for work request ${workRequestId} (${status})`,
        );
      }
      await this.sleep(this.pollIntervalMs);
    }
  }

  /** The messages of a failed work request, or undefined when it has none. */
  private async workRequestError(
    root: string,
    workRequestId: string,
    credentials: OciSignatureCredentials,
  ): Promise<string | undefined> {
    const response = await ociGet(
      this.fetchImpl,
      `${root}/workRequests/${encodeURIComponent(workRequestId)}/errors`,
      credentials,
      this.date,
    );
    if (!response.ok) return undefined;
    const page = (await response.json().catch(() => ({}))) as WorkRequestErrorPage;
    const messages = (page.items ?? []).flatMap(({ code, message }) => {
      if (message !== undefined && message !== '') return [message];
      if (code !== undefined && code !== '') return [code];
      return [];
    });
    return messages.length === 0 ? undefined : messages.join('; ');
  }
}

/**
 * One NoSQL table name, safe in both the URL path and the DDL statement.
 *
 * OCI NoSQL names start with a letter and hold only letters, digits and `_`
 * (the service rejects a hyphen or a quoted identifier); the adapter refuses
 * anything else instead of letting a name change the DDL.
 */
function tableName(name: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/u.test(name)) {
    throw new Error(
      `the NoSQL table name "${name}" must start with a letter and hold only letters, digits and "_"`,
    );
  }
  return name;
}
