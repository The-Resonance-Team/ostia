import type { Credentials } from '../credentials/credentials';

/**
 * Read the Credential fields an adapter needs.
 *
 * A missing field is a clear "not configured" error naming the Provider, the
 * Capability and every missing field - never a fake empty success. Values are
 * never part of the message.
 */
/**
 * The compartment a Provider list is scoped to.
 *
 * `oracleCompartmentId` when the Account sets it, else the tenancy - which is
 * also the root compartment. The signature's key id always keeps the tenancy,
 * so this only chooses where resources are listed.
 */
export function providerCompartment(
  credentials: Credentials,
  tenancyId: string,
  environmentVariable?: string,
): string {
  const fromEnvironment =
    environmentVariable === undefined ? undefined : process.env[environmentVariable];
  const configured = credentials.oracleCompartmentId ?? fromEnvironment;
  return configured === undefined || configured === '' ? tenancyId : configured;
}

export function requireCredentials(
  credentials: Credentials,
  provider: string,
  capability: string,
  fields: readonly string[],
): Record<string, string> {
  const missing = fields.filter((field) => !credentials[field]);
  if (missing.length > 0) {
    throw new Error(
      `${provider} is not configured for "${capability}": missing ${missing.join(', ')}`,
    );
  }
  return Object.fromEntries(fields.map((field) => [field, credentials[field]]));
}
