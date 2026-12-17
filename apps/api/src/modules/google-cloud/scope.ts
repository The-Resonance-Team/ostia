import type { GoogleCloudScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { GoogleCloudConnectionError } from './errors';

/** A Google Cloud project id, e.g. fixture-project. */
const PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u;

/** A Google Cloud organization id: the numeric resource id. */
const ORGANIZATION_ID_PATTERN = /^\d{6,20}$/u;

/** The service account JSON; validated for the two fields a token needs. */
export function readGoogleServiceAccountKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '')
    throw new GoogleCloudConnectionError('Enter the Google Cloud service account JSON key.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new GoogleCloudConnectionError('The Google Cloud service account key is not valid JSON.');
  }
  if (
    !isRecord(parsed) ||
    typeof parsed.client_email !== 'string' ||
    typeof parsed.private_key !== 'string'
  )
    throw new GoogleCloudConnectionError(
      'The Google Cloud service account key must contain client_email and private_key.',
    );
  return value.trim();
}

/**
 * The project or organization scope; exactly one is required.
 *
 * The service account is not bound to one project, so the scope decides which
 * asset parent a read asks; an invalid id is refused before any request.
 */
export function readGoogleCloudScope(value: unknown): GoogleCloudScope {
  if (!isRecord(value)) throw new GoogleCloudConnectionError('Invalid Google Cloud scope.');
  const projectId = value.projectId;
  const organizationId = value.organizationId;
  if (
    projectId !== undefined &&
    (typeof projectId !== 'string' || !PROJECT_ID_PATTERN.test(projectId))
  )
    throw new GoogleCloudConnectionError('Invalid Google Cloud project id.');
  if (
    organizationId !== undefined &&
    (typeof organizationId !== 'string' || !ORGANIZATION_ID_PATTERN.test(organizationId))
  )
    throw new GoogleCloudConnectionError('Invalid Google Cloud organization id.');
  if ((projectId === undefined) === (organizationId === undefined))
    throw new GoogleCloudConnectionError(
      'Choose exactly one Google Cloud scope: a project or an organization.',
    );
  return {
    ...(projectId === undefined ? {} : { projectId }),
    ...(organizationId === undefined ? {} : { organizationId }),
  };
}

/** The Cloud Asset Inventory parent a scope reads. */
export function assetParent(scope: GoogleCloudScope): string {
  return scope.organizationId === undefined
    ? `projects/${scope.projectId ?? ''}`
    : `organizations/${scope.organizationId}`;
}
