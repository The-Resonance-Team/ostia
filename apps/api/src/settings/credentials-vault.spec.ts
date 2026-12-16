import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProviderHttpError, type FetchLike } from '../capabilities/http';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { CredentialStore } from '../credentials/credential-store';
import type { StoredCredentialAdapter } from '../credentials/credentials';
import { decodeSecretDocument } from '../credentials/secret-document';
import { CredentialsVault } from './credentials-vault';

/** A throwaway RSA key pair: the private key signs every OCI request. */
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const MASTER_KEY = 'a-master-key-of-16-plus';
const ENDPOINT = 'https://vault-management.us-ashburn-1.oci.oraclecloud.com';
const TENANCY = 'ocid1.tenancy.oc1..example';
const VAULT_ID = 'ocid1.vault.oc1.iad.example';
const KEY_ID = 'ocid1.key.oc1.iad.example';
const SECRET_ID = 'ocid1.vaultsecret.oc1.iad.example';

const REQUIRED = [
  'oracleOcid',
  'oracleUserOcid',
  'oracleFingerprint',
  'oraclePrivateKey',
  'oracleRegion',
] as const;
const OPTIONAL = [
  'oracleVaultManagementEndpoint',
  'oracleVaultId',
  'oracleVaultKeyId',
  'oracleVaultSecretId',
] as const;

/** Every Credential the Vault client reads, with the real signing key. */
function full(): Record<string, string> {
  return {
    oracleOcid: TENANCY,
    oracleUserOcid: 'ocid1.user.oc1..example',
    oracleFingerprint: 'aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99',
    oraclePrivateKey: privateKey,
    oracleRegion: 'us-ashburn-1',
    oracleVaultManagementEndpoint: ENDPOINT,
    oracleVaultId: VAULT_ID,
    oracleVaultKeyId: KEY_ID,
    oracleVaultSecretId: SECRET_ID,
  };
}

/** A Credential adapter for OCI backed by the given field values. */
function credentials(values: Record<string, string | undefined>): CredentialAdapters {
  const stored: StoredCredentialAdapter = {
    provider: 'oracle-cloud',
    fields: { storage: [...REQUIRED] },
    optionalFields: { storage: [...OPTIONAL] },
  };
  const store = new CredentialStore('/nonexistent/control-credentials.json');
  store.get = (_provider, _feature, fields) =>
    Object.fromEntries(
      fields.flatMap((field) => {
        const value = values[field];
        return value === undefined ? [] : [[field, value]];
      }),
    );
  return new CredentialAdapters(store, [stored]);
}

type VaultRequest = {
  readonly method: string;
  readonly url: URL;
  readonly headers: Record<string, string>;
  readonly body?: string;
};

type VaultAnswer = { readonly status?: number; readonly body?: unknown };

/** A fetch stub that records every request and answers from a handler - no network. */
function fakeFetch(answer: (request: VaultRequest) => VaultAnswer): {
  fetch: FetchLike;
  sent: VaultRequest[];
} {
  const sent: VaultRequest[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const request: VaultRequest = {
      method: init?.method ?? 'GET',
      url: new URL(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    sent.push(request);
    const { status = 200, body } = answer(request);
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch: fetchImpl, sent };
}

describe('CredentialsVault', () => {
  let dir: string;
  let file: string;
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'control-vault-'));
    file = join(dir, 'credentials.json');
    savedEnv = { ...process.env };
    process.env.CONTROL_CREDENTIALS_FILE = file;
    process.env.CONTROL_MASTER_KEY = MASTER_KEY;
  });

  afterEach(() => {
    process.env = savedEnv;
    rmSync(dir, { recursive: true, force: true });
  });

  test('a backup creates the secret when the name does not exist yet', async () => {
    writeFileSync(file, JSON.stringify({ __version: 2, 'oracle-cloud': { default: {} } }));
    const { fetch, sent } = fakeFetch((request) =>
      request.method === 'GET'
        ? { body: { items: [] } }
        : { body: { id: 'ocid1.vaultsecret.created' } },
    );
    const vault = new CredentialsVault({ credentials: credentials(full()), fetch });

    expect(await vault.backup()).toEqual({ secretId: 'ocid1.vaultsecret.created' });

    expect(sent.map((request) => request.method)).toEqual(['GET', 'POST']);
    expect(sent[0].url.pathname).toBe('/20180601/secrets');
    expect(sent[0].url.searchParams.get('compartmentId')).toBe(TENANCY);
    expect(sent[0].url.searchParams.get('name')).toBe('control-credentials');
    expect(sent[0].url.searchParams.get('vaultId')).toBe(VAULT_ID);
    expect(sent[1].url.pathname).toBe('/20180601/secrets');
    expect(sent[1].headers.authorization).toMatch(/^Signature version="1",keyId="/u);
    expect(JSON.parse(sent[1].body ?? '{}')).toEqual({
      compartmentId: TENANCY,
      keyId: KEY_ID,
      secretName: 'control-credentials',
      vaultId: VAULT_ID,
      secretContent: {
        contentType: 'BASE64',
        content: Buffer.from(readFileSync(file, 'utf8'), 'utf8').toString('base64'),
      },
    });
  });

  test('a backup updates the secret when the name exists', async () => {
    writeFileSync(file, '{}');
    const { fetch, sent } = fakeFetch((request) =>
      request.method === 'GET'
        ? { body: { items: [{ id: SECRET_ID, secretName: 'control-credentials' }] } }
        : { body: { id: SECRET_ID } },
    );
    const vault = new CredentialsVault({ credentials: credentials(full()), fetch });

    expect(await vault.backup({ secretName: 'control-credentials' })).toEqual({
      secretId: SECRET_ID,
    });

    expect(sent.map((request) => request.method)).toEqual(['GET', 'PUT']);
    expect(sent[1].url.pathname).toBe(`/20180601/secrets/${SECRET_ID}`);
    // An update only replaces the content: the secret's identity stays.
    expect(Object.keys(JSON.parse(sent[1].body ?? '{}'))).toEqual(['secretContent']);
  });

  test('a restore rejects a document that does not decode to a JSON object', async () => {
    const original = JSON.stringify({ __version: 2, 'oracle-cloud': { default: {} } });
    writeFileSync(file, original);
    const content = Buffer.from(JSON.stringify([1, 2, 3]), 'utf8').toString('base64');
    const { fetch } = fakeFetch(() => ({
      body: { secretBundleContent: { contentType: 'BASE64', content } },
    }));
    const vault = new CredentialsVault({ credentials: credentials(full()), fetch });

    await expect(vault.restore({ secretId: SECRET_ID })).rejects.toThrow(
      /does not hold a Credentials document/u,
    );
    // The rejected document never replaced the file.
    expect(readFileSync(file, 'utf8')).toBe(original);
  });

  test('a restore writes the file atomically and round-trips a backup', async () => {
    const document = {
      __version: 2,
      'oracle-cloud': { default: { storage: { oracleVaultId: VAULT_ID } } },
    };
    writeFileSync(file, JSON.stringify(document));
    let backedUp: string | undefined;
    const { fetch } = fakeFetch((request) => {
      if (request.method === 'GET' && request.url.pathname === '/20180601/secrets') {
        return { body: { items: [] } };
      }
      if (request.method === 'POST') {
        const body = JSON.parse(request.body ?? '{}') as {
          secretContent: { content: string };
        };
        backedUp = body.secretContent.content;
        return { body: { id: SECRET_ID } };
      }
      return { body: { secretBundleContent: { contentType: 'BASE64', content: backedUp } } };
    });
    const vault = new CredentialsVault({ credentials: credentials(full()), fetch });

    const { secretId } = await vault.backup();
    // The local file is lost; the Vault copy is the only one left.
    rmSync(file);
    expect(await vault.restore({ secretId })).toEqual({ restored: true });

    expect(decodeSecretDocument(readFileSync(file, 'utf8'), MASTER_KEY)).toEqual(document);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  test('a missing Vault credential names the field, never its value', async () => {
    writeFileSync(file, '{}');
    const { oracleVaultId: _vaultId, ...values } = full();
    const { fetch, sent } = fakeFetch(() => ({ body: { items: [] } }));
    const vault = new CredentialsVault({ credentials: credentials(values), fetch });

    await expect(vault.backup()).rejects.toThrow(/missing oracleVaultId/u);
    expect(sent).toEqual([]);
  });

  test('a Vault HTTP error keeps its status and OCI message', async () => {
    writeFileSync(file, '{}');
    const { fetch } = fakeFetch(() => ({
      status: 404,
      body: { code: 'NotAuthorizedOrNotFound', message: 'secret not found' },
    }));
    const vault = new CredentialsVault({ credentials: credentials(full()), fetch });

    const error: unknown = await vault.restore({ secretId: SECRET_ID }).catch((caught) => caught);
    expect(error).toBeInstanceOf(ProviderHttpError);
    expect((error as ProviderHttpError).status).toBe(404);
    expect((error as Error).message).toContain('secret not found');
  });
});
