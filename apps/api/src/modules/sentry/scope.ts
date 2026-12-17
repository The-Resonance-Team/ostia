import type { SentryScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { SentryConnectionError } from './errors';

/** A Sentry organization slug. */
const ORGANIZATION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

/** The auth token; never echoed by a summary. */
export function readSentryToken(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new SentryConnectionError('Enter the Sentry auth token.');
  return value.trim();
}

/**
 * The organization scope.
 *
 * Optional: the token sees every organization it was granted, and the scope
 * narrows reads to one slug without widening them.
 */
export function readSentryScope(value: unknown): SentryScope {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) throw new SentryConnectionError('Invalid Sentry scope.');
  const organization = value.organization;
  if (organization === undefined || organization === null || organization === '') return {};
  if (typeof organization !== 'string' || !ORGANIZATION_PATTERN.test(organization.trim()))
    throw new SentryConnectionError('Invalid Sentry organization.');
  return { organization: organization.trim() };
}
