import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CredentialAccess } from './credential-access';
import { CredentialStore } from './credential-store';

function access(file: Record<string, unknown>): CredentialAccess {
  const dir = mkdtempSync(join(tmpdir(), 'credential-access-'));
  const path = join(dir, 'credentials.json');
  writeFileSync(path, JSON.stringify(file));
  return new CredentialAccess(new CredentialStore(path));
}

describe('the Credential access port', () => {
  const file = {
    cloudflare: {
      default: {
        storage: { cloudflareApiToken: 'fake-token', cloudflareAccountId: 'a'.repeat(32) },
        notifications: { cloudflareApiToken: 'fake-token' },
      },
      second: {
        storage: { cloudflareApiToken: 'fake-token-2' },
        __meta: { id: '11111111-1111-4111-8111-111111111111' },
      },
    },
    resend: {
      default: {
        notifications: {
          resendApiKey: 'fake-resend-key',
          resendFrom: 'from@example.test',
          resendTo: 'to@example.test',
        },
      },
    },
  };

  test('lists the implicit default first and keeps stable identities', () => {
    const credentials = access(file);
    expect(credentials.accounts('cloudflare')).toEqual(['default', 'second']);
    expect(credentials.accountIdentity('cloudflare', 'default')).toBe('default');
    expect(credentials.accountIdentity('cloudflare', 'second')).toBe(
      '11111111-1111-4111-8111-111111111111',
    );
    const unlabelled = access({ resend: { beta: { notifications: { resendApiKey: 'x' } } } });
    expect(unlabelled.accountIdentity('resend', 'beta')).toBe('label:beta');
  });

  test('is configured only when every required field is present', () => {
    const credentials = access(file);
    expect(credentials.fieldsFor('cloudflare', 'storage')).toEqual([
      'cloudflareApiToken',
      'cloudflareAccountId',
    ]);
    expect(credentials.isConfigured('cloudflare', 'storage', 'default')).toBe(true);
    // The second account has no Cloudflare Account ID.
    expect(credentials.isConfigured('cloudflare', 'storage', 'second')).toBe(false);
    // A capability the Provider does not declare is never configured.
    expect(credentials.isConfigured('sentry', 'storage')).toBe(false);
    expect(credentials.isConfigured('oracle-cloud', 'cache')).toBe(false);
  });

  test('resolves required and optional fields without inventing values', () => {
    const credentials = access(file);
    expect(credentials.get('resend', 'notifications')).toEqual({
      resendApiKey: 'fake-resend-key',
      resendFrom: 'from@example.test',
      resendTo: 'to@example.test',
    });
    expect(credentials.get('cloudflare', 'storage', 'second')).toEqual({
      cloudflareApiToken: 'fake-token-2',
    });
    expect(credentials.get('cloudflare', 'storage', 'missing')).toEqual({});
  });
});
