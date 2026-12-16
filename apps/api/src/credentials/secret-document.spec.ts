import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import { describe, expect, test } from 'bun:test';
import {
  decodeSecretDocument,
  encodeSecretDocument,
  masterKey,
  MIN_MASTER_KEY_LENGTH,
} from './secret-document';

const document = { cloudflare: { database: { cloudflareApiToken: 'super-secret-token' } } };

/** Long enough to pass the master key length check. */
const KEY = 'a-master-key-of-16-plus';

describe('secret document codec', () => {
  test('round-trips plaintext without a master key', () => {
    const raw = encodeSecretDocument(document);
    expect(raw).toContain('super-secret-token');
    expect(decodeSecretDocument(raw)).toEqual(document);
  });

  test('round-trips encrypted with a master key', () => {
    const raw = encodeSecretDocument(document, KEY);
    expect(raw).not.toContain('super-secret-token');
    expect(JSON.parse(raw)).toMatchObject({ v: 2, enc: 'aes-256-gcm' });
    expect(decodeSecretDocument(raw, KEY)).toEqual(document);
  });

  test('stores the scrypt cost in the envelope', () => {
    expect(JSON.parse(encodeSecretDocument(document, KEY))).toMatchObject({
      n: 2 ** 17,
      r: 8,
      p: 1,
    });
  });

  test('decodes an envelope written before the cost was stored (N=2^14)', () => {
    expect(decodeSecretDocument(legacyEnvelope(document, KEY), KEY)).toEqual(document);
  });

  test('encrypts with a fresh salt and iv every time', () => {
    expect(encodeSecretDocument(document, KEY)).not.toBe(encodeSecretDocument(document, KEY));
  });

  test('fails closed when an encrypted document has no key', () => {
    const raw = encodeSecretDocument(document, KEY);
    expect(() => decodeSecretDocument(raw)).toThrow(/CONTROL_MASTER_KEY/u);
  });

  test('a wrong key throws instead of returning a document', () => {
    const raw = encodeSecretDocument(document, KEY);
    expect(() => decodeSecretDocument(raw, 'another-master-key')).toThrow();
  });

  test('fails on a modified document', () => {
    const raw = encodeSecretDocument(document, KEY);
    const tampered = JSON.parse(raw);
    tampered.data = Buffer.from('tampered').toString('base64');
    expect(() => decodeSecretDocument(JSON.stringify(tampered), KEY)).toThrow();
  });

  test('decodes a plaintext file even when a key is configured', () => {
    expect(decodeSecretDocument(encodeSecretDocument(document), KEY)).toEqual(document);
  });
});

describe('masterKey', () => {
  test('unset or empty means plaintext storage', () => {
    expect(masterKey({})).toBeUndefined();
    expect(masterKey({ CONTROL_MASTER_KEY: '' })).toBeUndefined();
  });

  test('a key shorter than the minimum is rejected with a clear error', () => {
    expect(() => masterKey({ CONTROL_MASTER_KEY: 'too-short' })).toThrow(
      new RegExp(`CONTROL_MASTER_KEY must be at least ${MIN_MASTER_KEY_LENGTH}`, 'u'),
    );
  });

  test('a long enough key is returned unchanged', () => {
    expect(masterKey({ CONTROL_MASTER_KEY: KEY })).toBe(KEY);
  });
});

/** An envelope as written before n/r/p were stored: scrypt N=2^14, r=8, p=1. */
function legacyEnvelope(value: unknown, key: string): string {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const derived = scryptSync(key, salt, 32, { N: 2 ** 14, r: 8, p: 1 });
  const cipher = createCipheriv('aes-256-gcm', derived, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: 2,
    enc: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  });
}
