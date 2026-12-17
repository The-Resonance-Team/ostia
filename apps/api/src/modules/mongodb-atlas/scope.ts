import type { AtlasScope } from '@ostia/contracts';
import { AtlasConnectionError } from './errors';

/** An Atlas project (group) id: a 24-character hex ObjectId. */
export const ATLAS_PROJECT_ID_PATTERN = /^[a-f0-9]{24}$/u;

/** The Atlas API public key (the Digest user); not a secret by itself. */
export function readAtlasPublicKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 4 || value.trim().length > 128)
    throw new AtlasConnectionError('Enter the MongoDB Atlas public key.');
  return value.trim();
}

/** The Atlas API private key (the Digest password); never echoed. */
export function readAtlasPrivateKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new AtlasConnectionError('Enter the MongoDB Atlas private key.');
  return value.trim();
}

/** The optional project scope. */
export function readAtlasScope(value: unknown): AtlasScope {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object') throw new AtlasConnectionError('Invalid Atlas scope.');
  const record = value as Record<string, unknown>;
  const projectId = record.projectId;
  if (
    projectId !== undefined &&
    (typeof projectId !== 'string' || !ATLAS_PROJECT_ID_PATTERN.test(projectId))
  )
    throw new AtlasConnectionError('Invalid Atlas project id.');
  return projectId === undefined ? {} : { projectId };
}
