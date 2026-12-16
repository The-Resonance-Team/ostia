import { describe, expect, test } from 'bun:test';
import { CredentialDecryptionError } from '../credentials/envelope';
import { KeyUnavailableError } from '../credentials/keyring';
import { toHttpError } from '../identity/http-error';
import { UnknownWorkspaceHostError } from '../identity/ingress';

describe('platform error mapping', () => {
  test('a key outage or a failed authentication is 503, never an empty answer', () => {
    expect(toHttpError(new KeyUnavailableError('KMS is down')).getStatus()).toBe(503);
    expect(toHttpError(new CredentialDecryptionError('bad tag')).getStatus()).toBe(503);
  });

  test('an unknown Workspace host is a 404', () => {
    expect(toHttpError(new UnknownWorkspaceHostError('nope.ostia.test')).getStatus()).toBe(404);
  });

  test('an unexpected error is a generic 500 that keeps its detail', () => {
    const mapped = toHttpError(new Error('connection string leaked'));
    expect(mapped.getStatus()).toBe(500);
    expect(JSON.stringify(mapped.getResponse())).not.toContain('connection string');
  });
});
