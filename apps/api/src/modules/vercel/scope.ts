import type { VercelScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { VercelConnectionError } from './errors';

/** A team or project identifier as the Vercel API accepts it. */
const ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/u;

/** The access token; never echoed by a summary. */
export function readVercelToken(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new VercelConnectionError('Enter the Vercel access token.');
  return value.trim();
}

function readOptionalId(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !ID_PATTERN.test(value.trim()))
    throw new VercelConnectionError(`Invalid ${label}.`);
  return value.trim();
}

/**
 * The team and project scope.
 *
 * Both are optional: without them the token's own user or team is read. They
 * are validated before any request is built, so a typo never becomes a URL.
 */
export function readVercelScope(value: unknown): VercelScope {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) throw new VercelConnectionError('Invalid Vercel scope.');
  const teamId = readOptionalId(value.teamId, 'Vercel team ID');
  const projectId = readOptionalId(value.projectId, 'Vercel project ID');
  return {
    ...(teamId === undefined ? {} : { teamId }),
    ...(projectId === undefined ? {} : { projectId }),
  };
}
