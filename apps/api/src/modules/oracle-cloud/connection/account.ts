import type { Capability } from '@ostia/contracts';
import { isRecord } from '../../../record';
import {
  isOracleFingerprint,
  isOracleRegion,
  isOracleTenancy,
  isOracleUser,
  readOracleCompartmentScope,
  readOraclePrivateKey,
} from './scope';

/**
 * One OCI signing principal: the tenancy/user/fingerprint whose RSA key
 * signs a request, plus the region that picks the endpoint.
 *
 * `privateKey` is secret: never log this object or return it from an HTTP
 * handler.
 */
export type OracleSigningMaterial = {
  readonly tenancy: string;
  readonly user: string;
  readonly fingerprint: string;
  readonly privateKey: string;
  readonly region: string;
};

/**
 * One Service connection's overrides of its Account defaults.
 *
 * An override may replace the signing principal and/or the resource scope.
 * It never changes the Account's resource tenancy implicitly: a delegated
 * connection must name that tenancy explicitly (ADR 0018).
 */
export type OracleServiceOverride = {
  readonly signing?: Partial<OracleSigningMaterial>;
  readonly resourceTenancy?: string;
  readonly compartment?: string;
};

/** The stored Oracle Cloud connection of one Account. */
export type OracleAccountDocument = {
  readonly account: string;
  /** The tenancy that owns the resources read. */
  readonly resourceTenancy: string;
  /** The Account's default signing principal. */
  readonly signing: OracleSigningMaterial;
  /** The Account's default compartment; the resource tenancy means the root. */
  readonly compartment: string;
  readonly overrides: Readonly<Partial<Record<Capability, OracleServiceOverride>>>;
};

/** The Credential field holding one Account's Oracle Cloud connection document. */
export const ORACLE_CLOUD_CONNECTION_FIELD = 'oracleCloudConnection';

const CAPABILITY_NAMES: ReadonlySet<string> = new Set([
  'notifications',
  'network',
  'database',
  'storage',
  'cache',
  'queue',
  'compute',
  'monitoring',
  'ai',
  'search',
]);

function readSigning(value: unknown): OracleSigningMaterial {
  if (
    !isRecord(value) ||
    !isOracleTenancy(value.tenancy) ||
    !isOracleUser(value.user) ||
    !isOracleFingerprint(value.fingerprint) ||
    !isOracleRegion(value.region)
  )
    throw new Error('Invalid shared Oracle Cloud connection');
  return {
    tenancy: value.tenancy,
    user: value.user,
    fingerprint: value.fingerprint,
    privateKey: readOraclePrivateKey(value.privateKey),
    region: value.region,
  };
}

function readOverride(value: unknown): OracleServiceOverride {
  if (!isRecord(value)) throw new Error('Invalid shared Oracle Cloud connection');
  const signing = isRecord(value.signing)
    ? Object.fromEntries(Object.entries(value.signing).filter(([, entry]) => entry !== undefined))
    : undefined;
  const partial: {
    tenancy?: string;
    user?: string;
    fingerprint?: string;
    region?: string;
    privateKey?: string;
  } = {};
  if (signing) {
    if (signing.tenancy !== undefined) {
      if (!isOracleTenancy(signing.tenancy))
        throw new Error('Invalid shared Oracle Cloud connection');
      partial.tenancy = signing.tenancy;
    }
    if (signing.user !== undefined) {
      if (!isOracleUser(signing.user)) throw new Error('Invalid shared Oracle Cloud connection');
      partial.user = signing.user;
    }
    if (signing.fingerprint !== undefined) {
      if (!isOracleFingerprint(signing.fingerprint))
        throw new Error('Invalid shared Oracle Cloud connection');
      partial.fingerprint = signing.fingerprint;
    }
    if (signing.region !== undefined) {
      if (!isOracleRegion(signing.region))
        throw new Error('Invalid shared Oracle Cloud connection');
      partial.region = signing.region;
    }
    if (signing.privateKey !== undefined)
      partial.privateKey = readOraclePrivateKey(signing.privateKey);
  }
  const resourceTenancy =
    value.resourceTenancy === undefined
      ? undefined
      : (() => {
          if (!isOracleTenancy(value.resourceTenancy))
            throw new Error('Invalid shared Oracle Cloud connection');
          return value.resourceTenancy;
        })();
  const compartment =
    value.compartment === undefined
      ? undefined
      : (() => {
          if (typeof value.compartment !== 'string')
            throw new Error('Invalid shared Oracle Cloud connection');
          return value.compartment;
        })();
  return {
    ...(Object.keys(partial).length > 0 && { signing: partial }),
    ...(resourceTenancy !== undefined && { resourceTenancy }),
    ...(compartment !== undefined && { compartment }),
  };
}

/**
 * Parse one stored Account document.
 *
 * A document that cannot be understood is an error, not a silently empty
 * Account: a lost private key is lost access.
 */
export function parseOracleAccountDocument(value: unknown): OracleAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Oracle Cloud connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Oracle Cloud connection');
  if (!isOracleTenancy(parsed.resourceTenancy))
    throw new Error('Invalid shared Oracle Cloud connection');
  const signing = readSigning(parsed.signing);
  const root = readOracleCompartmentScope(parsed.compartment, parsed.resourceTenancy);
  const overrides: Partial<Record<Capability, OracleServiceOverride>> = {};
  if (parsed.overrides !== undefined) {
    if (!isRecord(parsed.overrides)) throw new Error('Invalid shared Oracle Cloud connection');
    for (const [capability, entry] of Object.entries(parsed.overrides)) {
      if (!CAPABILITY_NAMES.has(capability))
        throw new Error('Invalid shared Oracle Cloud connection');
      overrides[capability as Capability] = readOverride(entry);
    }
  }
  return {
    account: parsed.account,
    resourceTenancy: parsed.resourceTenancy,
    signing,
    compartment: root.compartment,
    overrides,
  };
}

/** Serialize one Account document; private keys stay inside the document. */
export function serializeOracleAccountDocument(document: OracleAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Service connection's effective principal and scope. */
export type OracleResolvedServiceScope = {
  readonly capability: Capability;
  readonly signing: OracleSigningMaterial;
  readonly resourceTenancy: string;
  readonly region: string;
  readonly compartment: string;
  readonly root: boolean;
  /** True when the signing principal's tenancy differs from the resource tenancy. */
  readonly delegated: boolean;
  /** True when a Service override contributed to this scope. */
  readonly overridden: boolean;
};

/**
 * Resolve one Service connection against its Account defaults (ADR 0018).
 *
 * The resource tenancy is the Account's unless the override names another
 * one explicitly - a replacement signing principal does not move it, even
 * when that principal belongs to another tenancy. Region and compartment
 * come from the override first, then the signing principal and Account.
 */
export function resolveOracleServiceScope(
  document: OracleAccountDocument,
  capability: Capability,
): OracleResolvedServiceScope {
  const override = document.overrides[capability];
  const signing: OracleSigningMaterial = {
    ...document.signing,
    ...definedFields(override?.signing),
  };
  const resourceTenancy = override?.resourceTenancy ?? document.resourceTenancy;
  const compartment = readOracleCompartmentScope(
    override?.compartment ?? document.compartment,
    resourceTenancy,
  );
  return {
    capability,
    signing,
    resourceTenancy,
    region: signing.region,
    compartment: compartment.compartment,
    root: compartment.root,
    delegated: signing.tenancy !== resourceTenancy,
    overridden: override !== undefined && Object.keys(override).length > 0,
  };
}

function definedFields(
  value: Partial<OracleSigningMaterial> | undefined,
): Partial<OracleSigningMaterial> {
  if (value === undefined) return {};
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined));
}

/** The non-secret summary of one signing principal. */
export function signingSummary(signing: OracleSigningMaterial) {
  return {
    tenancy: signing.tenancy,
    user: signing.user,
    fingerprint: signing.fingerprint,
    region: signing.region,
  };
}
