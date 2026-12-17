import type { AzureScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { AzureConnectionError } from './errors';

/** A tenant id: a GUID or the tenant's domain name. */
const TENANT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{1,252}$/u;

/** A subscription, tenant or client id: the ARM GUID shape. */
const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** The service principal application (client) id. */
export function readAzureClientId(value: unknown): string {
  if (typeof value !== 'string' || !GUID_PATTERN.test(value.trim()))
    throw new AzureConnectionError('Enter the Azure client id (a GUID).');
  return value.trim();
}

/** The service principal secret; never echoed by a summary. */
export function readAzureClientSecret(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 1024)
    throw new AzureConnectionError('Enter the Azure client secret.');
  return value.trim();
}

/**
 * The tenant/subscription scope.
 *
 * The tenant issues the token and the subscription bounds every ARM read, so
 * both are required; each is refused before any request is built.
 */
export function readAzureScope(value: unknown): AzureScope {
  if (!isRecord(value)) throw new AzureConnectionError('Invalid Azure scope.');
  const tenantId = value.tenantId;
  const subscriptionId = value.subscriptionId;
  if (typeof tenantId !== 'string' || !TENANT_PATTERN.test(tenantId))
    throw new AzureConnectionError('Enter the Azure tenant id or domain.');
  if (typeof subscriptionId !== 'string' || !GUID_PATTERN.test(subscriptionId))
    throw new AzureConnectionError('Enter the Azure subscription id (a GUID).');
  return { tenantId, subscriptionId };
}
