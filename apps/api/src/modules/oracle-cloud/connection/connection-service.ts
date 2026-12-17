import type {
  Capability,
  OracleCloudAccountSummary,
  OracleCloudConnectRequest,
  OracleCloudConnectionReport,
  OracleServiceConnectionReport,
  OracleServiceConnectionRequest,
  OracleServiceScopeSummary,
} from '@ostia/contracts';
import {
  resolveOracleServiceScope,
  signingSummary,
  type OracleAccountDocument,
  type OracleServiceOverride,
  type OracleSigningMaterial,
} from './account';
import { OracleCloudConnectionError } from './errors';
import {
  isOracleCompartment,
  isOracleFingerprint,
  isOracleRegion,
  isOracleTenancy,
  isOracleUser,
  readOracleCompartmentScope,
  readOraclePrivateKey,
} from './scope';

/** The Capabilities the Oracle Cloud catalog declares. */
export const ORACLE_CLOUD_CAPABILITIES: readonly Capability[] = [
  'notifications',
  'network',
  'database',
  'storage',
  'compute',
  'monitoring',
];

export type OracleCloudConnectionOptions = {
  readonly now?: () => Date;
};

/** One connect or update result: the new document plus its summary. */
export type OracleCloudConnectionResult = {
  readonly document: OracleAccountDocument;
  readonly status: OracleCloudAccountSummary;
};

/**
 * The Oracle Cloud connection layer (ADR 0018).
 *
 * An Account owns a default signing principal and a resource scope; each
 * Service connection can override the principal, region or compartment. The
 * resource tenancy is never inferred from a replacement principal: a
 * delegated connection must say which tenancy it reads. The root compartment
 * is explicit - it is the resource tenancy OCID, never an empty string read
 * as "somewhere else".
 *
 * The service owns no storage: a caller reads the document, calls it, and
 * writes the result back.
 */
export class OracleCloudConnectionService {
  private readonly now: () => Date;

  constructor(options: OracleCloudConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  /** The non-secret summary of one Account and its Service connections. */
  status(document: OracleAccountDocument): OracleCloudAccountSummary {
    const services = this.serviceSummaries(document);
    return {
      account: document.account,
      configured: true,
      signing: signingSummary(document.signing),
      scope: {
        tenancy: document.resourceTenancy,
        compartment: document.compartment,
        root: document.compartment === document.resourceTenancy,
      },
      services,
    };
  }

  /** The connection state across Accounts; never a private key. */
  report(documents: readonly OracleAccountDocument[]): OracleCloudConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** The effective scope of one Service connection. */
  resolve(document: OracleAccountDocument, capability: Capability) {
    if (!ORACLE_CLOUD_CAPABILITIES.includes(capability))
      throw new OracleCloudConnectionError(`Oracle Cloud does not serve "${capability}".`);
    return resolveOracleServiceScope(document, capability);
  }

  /** One Service connection's summary, flagged when it overrides defaults. */
  serviceSummary(
    document: OracleAccountDocument,
    capability: Capability,
  ): OracleServiceScopeSummary {
    const resolved = this.resolve(document, capability);
    return {
      capability,
      signing: signingSummary(resolved.signing),
      scope: {
        tenancy: resolved.resourceTenancy,
        compartment: resolved.compartment,
        root: resolved.root,
      },
      delegated: resolved.delegated,
      overridden: resolved.overridden,
    };
  }

  /**
   * Connect or replace one Account's defaults.
   *
   * The resource tenancy defaults to the signing tenancy on first connect and
   * is kept on a reconnect unless the request names one. Existing Service
   * overrides are kept only when they still resolve against the new scope;
   * otherwise the caller must remove or update them first rather than have
   * one silently dropped.
   */
  connect(
    existing: OracleAccountDocument | undefined,
    request: OracleCloudConnectRequest,
  ): OracleCloudConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new OracleCloudConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new OracleCloudConnectionError('Choose another account label.');
    const signing = readSigning(request);
    const resourceTenancy = request.resourceTenancy ?? existing?.resourceTenancy ?? signing.tenancy;
    if (!isOracleTenancy(resourceTenancy))
      throw new OracleCloudConnectionError('Enter a valid OCI resource tenancy OCID.');
    const scope = readOracleCompartmentScope(
      request.oracleCompartmentId ?? existing?.compartment,
      resourceTenancy,
    );
    const document: OracleAccountDocument = {
      account: request.account,
      resourceTenancy,
      signing,
      compartment: scope.compartment,
      overrides: existing?.overrides ?? {},
    };
    for (const capability of Object.keys(document.overrides) as Capability[]) {
      try {
        this.resolve(document, capability);
      } catch (error) {
        throw new OracleCloudConnectionError(
          `The ${capability} service connection no longer fits this Account. Update or remove it first. ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return { document, status: this.status(document) };
  }

  /**
   * Update the Account defaults the ported connection form writes: region,
   * compartment and optionally the signing key fields.
   */
  updateDefaults(
    document: OracleAccountDocument,
    update: {
      readonly oracleRegion?: string;
      readonly oracleCompartmentId?: string;
      readonly signingKey?: {
        readonly oracleUserOcid?: string;
        readonly oracleFingerprint?: string;
        readonly oraclePrivateKey?: string;
      };
    },
  ): OracleCloudConnectionResult {
    const signing: OracleSigningMaterial = {
      ...document.signing,
      ...(update.oracleRegion === undefined ? {} : { region: readRegion(update.oracleRegion) }),
      ...(update.signingKey?.oracleUserOcid === undefined
        ? {}
        : { user: readUser(update.signingKey.oracleUserOcid) }),
      ...(update.signingKey?.oracleFingerprint === undefined
        ? {}
        : { fingerprint: readFingerprint(update.signingKey.oracleFingerprint) }),
      ...(update.signingKey?.oraclePrivateKey === undefined
        ? {}
        : { privateKey: readOraclePrivateKey(update.signingKey.oraclePrivateKey) }),
    };
    const scope = readOracleCompartmentScope(
      update.oracleCompartmentId ?? document.compartment,
      document.resourceTenancy,
    );
    const next: OracleAccountDocument = { ...document, signing, compartment: scope.compartment };
    for (const capability of Object.keys(next.overrides) as Capability[])
      this.resolve(next, capability);
    return { document: next, status: this.status(next) };
  }

  /**
   * Set one Service connection's override.
   *
   * The signing key fields move together: a key id is tenancy/user/fingerprint
   * and the private key signs for it, so a partial identity is refused.
   */
  setService(
    document: OracleAccountDocument,
    request: OracleServiceConnectionRequest,
  ): { document: OracleAccountDocument; status: OracleServiceConnectionReport } {
    if (!ORACLE_CLOUD_CAPABILITIES.includes(request.capability))
      throw new OracleCloudConnectionError(`Oracle Cloud does not serve "${request.capability}".`);
    const keyFields = [
      request.oracleUserOcid,
      request.oracleFingerprint,
      request.oraclePrivateKey,
    ].filter((value) => value !== undefined);
    if (keyFields.length > 0 && keyFields.length < 3)
      throw new OracleCloudConnectionError(
        'Enter the signing user, fingerprint and private key together.',
      );
    const signing =
      keyFields.length === 3
        ? {
            user: readUser(request.oracleUserOcid),
            fingerprint: readFingerprint(request.oracleFingerprint),
            privateKey: readOraclePrivateKey(request.oraclePrivateKey),
            ...(request.oracleRegion === undefined
              ? {}
              : { region: readRegion(request.oracleRegion) }),
          }
        : request.oracleRegion === undefined
          ? undefined
          : { region: readRegion(request.oracleRegion) };
    const resourceTenancy =
      request.resourceTenancy === undefined ? undefined : readTenancy(request.resourceTenancy);
    if (resourceTenancy !== undefined && !isOracleTenancy(resourceTenancy))
      throw new OracleCloudConnectionError('Enter a valid OCI resource tenancy OCID.');
    const previous = document.overrides[request.capability];
    const compartmentSource = request.oracleCompartmentId ?? previous?.compartment;
    const baseTenancy = resourceTenancy ?? previous?.resourceTenancy ?? document.resourceTenancy;
    const compartment =
      compartmentSource === undefined
        ? undefined
        : readOracleCompartmentScope(compartmentSource, baseTenancy).compartment;
    if (signing === undefined && compartment === undefined && resourceTenancy === undefined)
      throw new OracleCloudConnectionError('Enter a signing key, region or scope to override.');
    const override: OracleServiceOverride = {
      ...(previous?.signing === undefined ? {} : { signing: previous.signing }),
      ...(signing === undefined ? {} : { signing: { ...previous?.signing, ...signing } }),
      ...(resourceTenancy === undefined
        ? previous?.resourceTenancy === undefined
          ? {}
          : { resourceTenancy: previous.resourceTenancy }
        : { resourceTenancy }),
      ...(compartment === undefined ? {} : { compartment }),
    };
    const next: OracleAccountDocument = {
      ...document,
      overrides: { ...document.overrides, [request.capability]: override },
    };
    const resolved = this.resolve(next, request.capability);
    return {
      document: next,
      status: {
        account: document.account,
        capability: request.capability,
        signing: signingSummary(resolved.signing),
        scope: {
          tenancy: resolved.resourceTenancy,
          compartment: resolved.compartment,
          root: resolved.root,
        },
        delegated: resolved.delegated,
        overridden: true,
      },
    };
  }

  /** Remove one Service connection override; the Account defaults apply again. */
  clearService(
    document: OracleAccountDocument,
    capability: Capability,
  ): { document: OracleAccountDocument; status: OracleServiceConnectionReport } {
    if (!ORACLE_CLOUD_CAPABILITIES.includes(capability))
      throw new OracleCloudConnectionError(`Oracle Cloud does not serve "${capability}".`);
    const overrides = { ...document.overrides };
    delete overrides[capability];
    const next: OracleAccountDocument = { ...document, overrides };
    const resolved = this.resolve(next, capability);
    return {
      document: next,
      status: {
        account: document.account,
        capability,
        signing: signingSummary(resolved.signing),
        scope: {
          tenancy: resolved.resourceTenancy,
          compartment: resolved.compartment,
          root: resolved.root,
        },
        delegated: resolved.delegated,
        overridden: false,
      },
    };
  }

  private serviceSummaries(document: OracleAccountDocument): OracleServiceScopeSummary[] {
    const capabilities = new Set<Capability>([
      ...ORACLE_CLOUD_CAPABILITIES,
      ...(Object.keys(document.overrides) as Capability[]),
    ]);
    return [...capabilities].map((capability) => this.serviceSummary(document, capability));
  }
}

/**
 * Validate the OCI signing fields of a connect or discovery request.
 *
 * The region becomes part of the endpoint host, so it is checked before any
 * request is built; an invalid key is refused rather than signed with.
 */
export function readOracleSigningKey(value: {
  readonly oracleOcid?: unknown;
  readonly oracleUserOcid?: unknown;
  readonly oracleFingerprint?: unknown;
  readonly oraclePrivateKey?: unknown;
  readonly oracleRegion?: unknown;
}): OracleSigningMaterial {
  return {
    tenancy: readTenancy(value.oracleOcid),
    user: readUser(value.oracleUserOcid),
    fingerprint: readFingerprint(value.oracleFingerprint),
    privateKey: readOraclePrivateKey(value.oraclePrivateKey),
    region: readRegion(value.oracleRegion),
  };
}

function readSigning(request: OracleCloudConnectRequest): OracleSigningMaterial {
  return readOracleSigningKey(request);
}

function readTenancy(value: unknown): string {
  if (!isOracleTenancy(value))
    throw new OracleCloudConnectionError('Enter a commercial OCI tenancy OCID.');
  return value;
}

function readUser(value: unknown): string {
  if (!isOracleUser(value)) throw new OracleCloudConnectionError('Enter an OCI user OCID.');
  return value;
}

function readFingerprint(value: unknown): string {
  if (!isOracleFingerprint(value))
    throw new OracleCloudConnectionError('Enter the API key fingerprint.');
  return value;
}

function readRegion(value: unknown): string {
  if (!isOracleRegion(value))
    throw new OracleCloudConnectionError('Enter a commercial OCI region.');
  return value;
}

/** The root compartment is explicit: an empty value is the resource tenancy. */
export function readExplicitCompartment(value: unknown, resourceTenancy: string): string {
  return readOracleCompartmentScope(value, resourceTenancy).compartment;
}

export { isOracleCompartment };
