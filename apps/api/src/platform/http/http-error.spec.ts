import { describe, expect, test } from 'bun:test';
import {
  AccountDeletionBlockedError,
  AccountNotMemberError,
  ExportNotFoundError,
  WorkspaceUnavailableError,
} from '../account/account-data';
import { AbuseLimitExceededError } from '../abuse/abuse-limiter';
import {
  BetaAccessRequiredError,
  BetaInviteExistsError,
  BetaInviteInvalidError,
} from '../beta/beta-admission';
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

  test('account data refusals keep their meaning over HTTP', () => {
    expect(toHttpError(new AccountNotMemberError()).getStatus()).toBe(403);
    expect(toHttpError(new WorkspaceUnavailableError()).getStatus()).toBe(409);
    expect(toHttpError(new ExportNotFoundError()).getStatus()).toBe(404);
    expect(toHttpError(new AccountDeletionBlockedError(['alpha'])).getStatus()).toBe(409);
  });

  test('an abuse refusal is a 429 that carries its retry', () => {
    const mapped = toHttpError(new AbuseLimitExceededError('account.export', 42));
    expect(mapped.getStatus()).toBe(429);
    expect(mapped.getResponse()).toMatchObject({
      retryAfterSeconds: 42,
      operation: 'account.export',
    });
  });

  test('beta invite failures are a 400, a 409 and a 403', () => {
    expect(toHttpError(new BetaInviteInvalidError()).getStatus()).toBe(400);
    expect(toHttpError(new BetaInviteExistsError('a@example.test')).getStatus()).toBe(409);
    expect(toHttpError(new BetaAccessRequiredError()).getStatus()).toBe(403);
  });

  test('an unexpected error is a generic 500 that keeps its detail', () => {
    const mapped = toHttpError(new Error('connection string leaked'));
    expect(mapped.getStatus()).toBe(500);
    expect(JSON.stringify(mapped.getResponse())).not.toContain('connection string');
  });
});
