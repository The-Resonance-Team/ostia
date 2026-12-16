import { describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { CredentialDecryptionError, open, seal, type CredentialContext } from './envelope';
import { EnvKeyring, KeyUnavailableError, UnavailableKeyring } from './keyring';

const context: CredentialContext = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  provider: 'cloudflare',
  account: 'default',
  capability: 'storage',
  field: 'apiToken',
  version: 1,
};

function keyring(active: string, versions: string[]): EnvKeyring {
  return new EnvKeyring(new Map(versions.map((version) => [version, randomBytes(32)])), active);
}

describe('envelope encryption', () => {
  test('round-trips a value under its authenticated context', async () => {
    const ring = keyring('v1', ['v1']);
    const envelope = await seal('super-secret', context, ring);
    expect(envelope.keyVersion).toBe('v1');
    expect(await open(envelope, context, ring)).toBe('super-secret');
  });

  test('fails closed when the key version is missing', async () => {
    const written = await seal('super-secret', context, keyring('v1', ['v1']));
    const withoutV1 = keyring('v2', ['v2']);
    await expect(open(written, context, withoutV1)).rejects.toThrow(CredentialDecryptionError);
  });

  test('fails closed when the KMS is unavailable', async () => {
    const written = await seal('super-secret', context, keyring('v1', ['v1']));
    await expect(open(written, context, new UnavailableKeyring())).rejects.toThrow(
      CredentialDecryptionError,
    );
    await expect(seal('super-secret', context, new UnavailableKeyring())).rejects.toThrow(
      KeyUnavailableError,
    );
  });

  test('rejects a ciphertext moved to another address or version', async () => {
    const ring = keyring('v1', ['v1']);
    const envelope = await seal('super-secret', context, ring);
    for (const other of [
      { ...context, workspaceId: '22222222-2222-4222-8222-222222222222' },
      { ...context, field: 'otherField' },
      { ...context, version: 2 },
    ]) {
      await expect(open(envelope, other, ring)).rejects.toThrow(CredentialDecryptionError);
    }
  });

  test('rejects a modified ciphertext', async () => {
    const ring = keyring('v1', ['v1']);
    const envelope = await seal('super-secret', context, ring);
    const tampered = { ...envelope, ciphertext: Buffer.from('tampered') };
    await expect(open(tampered, context, ring)).rejects.toThrow(CredentialDecryptionError);
  });
});
