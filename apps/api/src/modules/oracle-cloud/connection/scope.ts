import { createPrivateKey } from 'node:crypto';
import { OracleCloudConnectionError } from './errors';

/** A commercial OCI region ID, e.g. `ap-singapore-1`. */
export const ORACLE_REGION_PATTERN = /^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/u;

const OCID_PATTERN = (kind: string) =>
  new RegExp(`^ocid1\\.${kind}\\.oc1\\.[a-z0-9.-]*\\.[a-z0-9]{1,400}$`, 'u');

const TENANCY_OCID = OCID_PATTERN('tenancy');
const USER_OCID = OCID_PATTERN('user');
const COMPARTMENT_OCID = OCID_PATTERN('compartment');

export function isOracleRegion(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 48 && ORACLE_REGION_PATTERN.test(value);
}

export function isOracleTenancy(value: unknown): value is string {
  return typeof value === 'string' && TENANCY_OCID.test(value);
}

export function isOracleUser(value: unknown): value is string {
  return typeof value === 'string' && USER_OCID.test(value);
}

export function isOracleCompartment(value: unknown): value is string {
  return typeof value === 'string' && COMPARTMENT_OCID.test(value);
}

export function isOracleFingerprint(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[\da-f]{2}:){15}[\da-f]{2}$/iu.test(value);
}

/** An RSA private key in PEM form, normalized from an escaped single line. */
export function readOraclePrivateKey(value: unknown): string {
  if (typeof value !== 'string' || value.length > 16_384)
    throw new OracleCloudConnectionError('Enter an unencrypted RSA private key in PEM format.');
  const pem = value.replace(/\\n/gu, '\n').trim();
  try {
    if (createPrivateKey(pem).asymmetricKeyType !== 'rsa') throw new Error('not RSA');
  } catch {
    throw new OracleCloudConnectionError('Enter an unencrypted RSA private key in PEM format.');
  }
  return pem;
}

/**
 * One compartment scope.
 *
 * The root compartment of a tenancy is the tenancy OCID itself, so selecting
 * the root is explicit: an empty value means the root, and a value that
 * equals the resource tenancy is the root. A different tenancy OCID is
 * refused rather than silently read as a child compartment, and a child
 * compartment is never reported as the root.
 */
export type OracleCompartmentScope = {
  readonly tenancy: string;
  readonly compartment: string;
  readonly root: boolean;
};

export function readOracleCompartmentScope(
  value: unknown,
  resourceTenancy: string,
): OracleCompartmentScope {
  if (!isOracleTenancy(resourceTenancy))
    throw new OracleCloudConnectionError('Enter a valid OCI resource tenancy OCID.');
  if (value === undefined || value === null || value === '')
    return { tenancy: resourceTenancy, compartment: resourceTenancy, root: true };
  if (typeof value !== 'string')
    throw new OracleCloudConnectionError('Enter a compartment OCID or select Tenancy root.');
  if (value === resourceTenancy)
    return { tenancy: resourceTenancy, compartment: resourceTenancy, root: true };
  if (TENANCY_OCID.test(value))
    throw new OracleCloudConnectionError(
      'The root compartment must be this Account resource tenancy; select Tenancy root.',
    );
  if (!COMPARTMENT_OCID.test(value))
    throw new OracleCloudConnectionError('Enter a compartment OCID or select Tenancy root.');
  return { tenancy: resourceTenancy, compartment: value, root: false };
}
