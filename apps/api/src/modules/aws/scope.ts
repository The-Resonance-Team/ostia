import type { AwsScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { AwsConnectionError } from './errors';

/** An AWS region name, e.g. us-east-1 or ap-southeast-1. */
const REGION_PATTERN = /^[a-z]{2,6}(?:-[a-z]+)+-\d{1,2}$/u;

/** The access key ID; never echoed by a summary. */
export function readAwsAccessKeyId(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 256)
    throw new AwsConnectionError('Enter the AWS access key ID.');
  return value.trim();
}

/** The secret access key; never echoed by a summary. */
export function readAwsSecretAccessKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new AwsConnectionError('Enter the AWS secret access key.');
  return value.trim();
}

/** The optional session token of temporary credentials; empty removes it. */
export function readAwsSessionToken(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 4096)
    throw new AwsConnectionError('Invalid AWS session token.');
  return value.trim();
}

/**
 * The region scope.
 *
 * Cloud Control is regional, so a region is always required; it is refused
 * before any request is built when it is not a region name.
 */
export function readAwsScope(value: unknown): AwsScope {
  if (!isRecord(value)) throw new AwsConnectionError('Invalid AWS scope.');
  const region = value.region;
  if (typeof region !== 'string' || !REGION_PATTERN.test(region))
    throw new AwsConnectionError('Enter an AWS region such as us-east-1.');
  return { region };
}
