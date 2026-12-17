import type { NeonScope } from '@ostia/contracts';
import { NeonConnectionError } from './errors';

/** A Neon project id, e.g. `shiny-wind-028834`. */
const PROJECT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/u;

/** A Neon organization id, e.g. `org-spring-garden-12345`. */
const ORGANIZATION_ID_PATTERN = /^org-[a-z0-9-]{1,64}$/u;

/** The API key; never echoed by a summary. */
export function readNeonApiKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new NeonConnectionError('Enter the Neon API key.');
  return value.trim();
}

/**
 * The optional project/organization scope.
 *
 * A key is not bound to one project, so the scope only narrows what a read
 * asks for; an invalid id is refused before any request is built.
 */
export function readNeonScope(value: unknown): NeonScope {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object') throw new NeonConnectionError('Invalid Neon scope.');
  const record = value as Record<string, unknown>;
  const projectId = record.projectId;
  const organizationId = record.organizationId;
  if (
    projectId !== undefined &&
    (typeof projectId !== 'string' || !PROJECT_ID_PATTERN.test(projectId))
  )
    throw new NeonConnectionError('Invalid Neon project id.');
  if (
    organizationId !== undefined &&
    (typeof organizationId !== 'string' || !ORGANIZATION_ID_PATTERN.test(organizationId))
  )
    throw new NeonConnectionError('Invalid Neon organization id.');
  return {
    ...(projectId === undefined ? {} : { projectId }),
    ...(organizationId === undefined ? {} : { organizationId }),
  };
}
