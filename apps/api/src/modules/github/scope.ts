import type { GithubScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { GithubConnectionError } from './errors';

/** A GitHub organization or user login. */
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/u;

/** A repository as `owner/name`. */
const REPOSITORY_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/u;

/** The token; never echoed by a summary. */
export function readGithubToken(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new GithubConnectionError('Enter the GitHub token.');
  return value.trim();
}

function readOptional(value: unknown, label: string, pattern: RegExp): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !pattern.test(value.trim()))
    throw new GithubConnectionError(`Invalid ${label}.`);
  return value.trim();
}

/**
 * The organization and repository scope.
 *
 * Both are optional filters over the repositories the token can already see;
 * they never widen what the token is allowed to read.
 */
export function readGithubScope(value: unknown): GithubScope {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) throw new GithubConnectionError('Invalid GitHub scope.');
  const organization = readOptional(value.organization, 'GitHub organization', LOGIN_PATTERN);
  const repository = readOptional(value.repository, 'GitHub repository', REPOSITORY_PATTERN);
  return {
    ...(organization === undefined ? {} : { organization }),
    ...(repository === undefined ? {} : { repository }),
  };
}

/**
 * Whether a repository full name is inside the scope.
 *
 * The filters only narrow what the token already sees; they never widen it.
 */
export function inGithubScope(fullName: string, scope: GithubScope): boolean {
  const [owner] = fullName.split('/');
  if (scope.organization !== undefined && owner !== scope.organization) return false;
  if (scope.repository !== undefined && fullName !== scope.repository) return false;
  return true;
}
