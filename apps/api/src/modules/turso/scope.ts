import type { TursoScope } from '@ostia/contracts';
import { TursoConnectionError } from './errors';

/** An organization slug as the Platform API returns it. */
const ORGANIZATION_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/u;

/** A database group name. */
const GROUP_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/u;

/** The platform token; never echoed by a summary. */
export function readTursoApiToken(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new TursoConnectionError('Enter the Turso platform API token.');
  return value.trim();
}

/** The optional organization/group scope. */
export function readTursoScope(value: unknown): TursoScope {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object') throw new TursoConnectionError('Invalid Turso scope.');
  const record = value as Record<string, unknown>;
  const organizationSlug = record.organizationSlug;
  const group = record.group;
  if (
    organizationSlug !== undefined &&
    (typeof organizationSlug !== 'string' || !ORGANIZATION_SLUG_PATTERN.test(organizationSlug))
  )
    throw new TursoConnectionError('Invalid Turso organization slug.');
  if (group !== undefined && (typeof group !== 'string' || !GROUP_PATTERN.test(group)))
    throw new TursoConnectionError('Invalid Turso database group.');
  return {
    ...(organizationSlug === undefined ? {} : { organizationSlug }),
    ...(group === undefined ? {} : { group }),
  };
}
