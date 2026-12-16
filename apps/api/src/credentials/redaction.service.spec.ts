import { describe, expect, test } from 'bun:test';
import { CredentialAdapters } from './credential-adapters';
import { CredentialStore } from './credential-store';
import { RedactionService } from './redaction.service';

/**
 * A Credentials file for the test, read through the real store: a fake
 * adapter would prove nothing about where the secret values come from.
 */
function adapters(
  values: Record<string, Record<string, Record<string, string>>>,
): CredentialAdapters {
  const store = new CredentialStore('/nonexistent/control-credentials.json');
  store.get = (provider, capability, fields) => {
    const entry = values[provider]?.[capability] ?? {};
    const resolved = Object.fromEntries(
      fields.filter((field) => entry[field]).map((field) => [field, entry[field]]),
    );
    if (!fields.length) return resolved;
    return resolved;
  };
  return new CredentialAdapters(store, [
    {
      provider: 'cloudflare',
      fields: { notifications: ['cloudflareApiToken'] },
      optionalFields: { notifications: ['cloudflareEmailEndpoint', 'cloudflareFrom'] },
    },
  ]);
}

describe('RedactionService', () => {
  test('redacts a stored Credential value that appears in a message', () => {
    const service = new RedactionService(
      adapters({
        cloudflare: {
          notifications: {
            cloudflareApiToken: 'cf-super-secret-token',
            cloudflareFrom: 'control@example.dev',
          },
        },
      }),
    );

    const redacted = service.redact(
      'POST https://api.cloudflare.com failed with Bearer cf-super-secret-token (from control@example.dev)',
    );

    expect(redacted).not.toContain('cf-super-secret-token');
    expect(redacted).not.toContain('control@example.dev');
    expect(redacted).toContain('[REDACTED]');
  });

  test('leaves text without a Credential value alone', () => {
    const service = new RedactionService(adapters({}));

    expect(service.redact('connection refused')).toBe('connection refused');
  });

  test('an unconfigured adapter contributes no value and does not throw', () => {
    const service = new RedactionService(adapters({ cloudflare: { notifications: {} } }));

    expect(service.secretValues()).toEqual([]);
    expect(service.redact('nothing to hide')).toBe('nothing to hide');
  });
});
