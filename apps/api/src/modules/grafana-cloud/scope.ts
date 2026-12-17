import type { GrafanaCloudScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { GrafanaCloudConnectionError } from './errors';

/** A Grafana Cloud organization slug, e.g. fixture-org. */
const ORGANIZATION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/u;

/** The Cloud Access Policy token; never echoed by a summary. */
export function readGrafanaCloudToken(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new GrafanaCloudConnectionError('Enter the Grafana Cloud Access Policy token.');
  return value.trim();
}

/**
 * The organization scope.
 *
 * Every Grafana Cloud read is org-scoped, so the organization is required;
 * it is refused before any request is built when it is not a slug.
 */
export function readGrafanaCloudScope(value: unknown): GrafanaCloudScope {
  if (!isRecord(value)) throw new GrafanaCloudConnectionError('Invalid Grafana Cloud scope.');
  const organization = value.organization;
  if (typeof organization !== 'string' || !ORGANIZATION_PATTERN.test(organization.trim()))
    throw new GrafanaCloudConnectionError('Enter the Grafana Cloud organization slug.');
  return { organization: organization.trim() };
}
