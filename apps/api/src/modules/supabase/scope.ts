import type { SupabaseScope } from '@ostia/contracts';
import { SupabaseConnectionError } from './errors';

/** A Supabase project reference: 20 lowercase letters and digits. */
export const SUPABASE_PROJECT_REF_PATTERN = /^[a-z0-9]{20}$/u;

/** An organization slug as the Management API returns it. */
const ORGANIZATION_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/u;

/** The Management API access token; never echoed by a summary. */
export function readSupabaseAccessToken(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new SupabaseConnectionError('Enter the Supabase access token.');
  return value.trim();
}

/**
 * The project reference.
 *
 * It becomes a host label for the storage data plane, so it is validated
 * strictly before any URL is built from it.
 */
export function readSupabaseProjectRef(value: unknown): string {
  if (typeof value !== 'string' || !SUPABASE_PROJECT_REF_PATTERN.test(value))
    throw new SupabaseConnectionError(
      'Enter the Supabase project reference (20 lowercase letters and digits).',
    );
  return value;
}

/** The optional organization slug. */
export function readSupabaseOrganizationSlug(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !ORGANIZATION_SLUG_PATTERN.test(value))
    throw new SupabaseConnectionError('Invalid Supabase organization slug.');
  return value;
}

/** The optional storage service key; never echoed by a summary. */
export function readSupabaseStorageServiceKey(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new SupabaseConnectionError('Enter the Supabase storage service key.');
  return value.trim();
}

/** The project/organization a read is narrowed to. */
export function readSupabaseScope(value: unknown): SupabaseScope {
  if (typeof value !== 'object' || value === null)
    throw new SupabaseConnectionError('Enter the Supabase project reference.');
  const record = value as Record<string, unknown>;
  const organizationSlug = readSupabaseOrganizationSlug(record.organizationSlug);
  return {
    projectRef: readSupabaseProjectRef(record.projectRef),
    ...(organizationSlug === undefined ? {} : { organizationSlug }),
  };
}
