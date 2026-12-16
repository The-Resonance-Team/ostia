import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { providerCompartment, requireCredentials } from '../capabilities/credentials';
import { jsonResult, type FetchLike } from '../capabilities/http';
import { ociGet } from '../capabilities/oci-signature';
import type { CredentialAdapters } from '../credentials/credential-adapters';
import { credentialsFilePath } from '../credentials/credential-store';
import type { AccountName, Credentials } from '../credentials/credentials';
import {
  decodeSecretDocument,
  encodeSecretDocument,
  masterKey,
} from '../credentials/secret-document';
import { signRequest } from '../notifications/oci-ons.adapter';
import { isRecord } from '../record';

/** The Provider and Capability whose Credentials reach the Vault. */
const PROVIDER = 'oracle-cloud';
const CAPABILITY = 'storage';

/** The Vault Secrets API version segment. */
const VAULT_API_VERSION = '20180601';

/** The secret name a backup uses when the caller does not name one. */
export const DEFAULT_VAULT_SECRET_NAME = 'control-credentials';

/** The Credential fields every Vault request signs with. */
const SIGNATURE_FIELDS = [
  'oracleOcid',
  'oracleUserOcid',
  'oracleFingerprint',
  'oraclePrivateKey',
] as const;

/** One Vault secret as `GET /secrets` lists it, trimmed. */
type SecretSummary = {
  readonly id?: string;
  readonly secretName?: string;
};

/** The `GET /secrets` answer. */
type SecretPage = {
  readonly items?: readonly SecretSummary[];
};

/** The `POST`/`PUT /secrets` answer: the written secret's metadata. */
type Secret = {
  readonly id?: string;
};

/** The `GET /secretBundles/{id}` answer: the stored content and its encoding. */
type SecretBundle = {
  readonly secretBundleContent?: {
    readonly contentType?: string;
    readonly content?: string;
  };
};

export type CredentialsVaultOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapters, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Backs the Credentials file up to OCI Vault and restores it from there.
 *
 * The Vault (infra/oracle-cloud/services/security.tf) keeps a copy of the
 * Credentials file, so a lost local file is recoverable. Credentials
 * (Capability `storage`): the usual OCI signature fields plus
 * `oracleVaultManagementEndpoint`, `oracleVaultId` and `oracleVaultKeyId`
 * for a backup; a restore needs only the endpoint because the caller names
 * the secret. Requests are signed with the OCI HTTP Signature: POST/PUT
 * through {@link signRequest}, GET through {@link ociGet}.
 *
 * The content never leaves this class: a backup answers the secret id and a
 * restore answers `{ restored: true }`, never the document.
 */
export class CredentialsVault {
  private readonly credentials: Pick<CredentialAdapters, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: CredentialsVaultOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  /**
   * Copies the Credentials file into the Vault secret named `secretName`,
   * creating the secret when it does not exist yet and updating it in place
   * when it does. Answers the secret's id, never its content.
   */
  async backup({
    secretName = DEFAULT_VAULT_SECRET_NAME,
    account,
  }: { secretName?: string; account?: AccountName } = {}): Promise<{ secretId: string }> {
    const credentials = this.credentials.get(PROVIDER, CAPABILITY, account);
    requireCredentials(credentials, PROVIDER, CAPABILITY, [
      ...SIGNATURE_FIELDS,
      'oracleVaultManagementEndpoint',
      'oracleVaultId',
      'oracleVaultKeyId',
    ]);
    const endpoint = trimEndpoint(credentials.oracleVaultManagementEndpoint);
    const vaultId = credentials.oracleVaultId;
    const content = Buffer.from(readCredentialsText(credentialsFilePath()), 'utf8').toString(
      'base64',
    );
    const compartmentId = providerCompartment(
      credentials,
      credentials.oracleOcid,
      'ORACLE_COMPARTMENT_OCID',
    );
    const existing = await this.findSecret(endpoint, credentials, {
      compartmentId,
      name: secretName,
      vaultId,
    });
    const secretContent = { contentType: 'BASE64', content };
    const body =
      existing === undefined
        ? {
            compartmentId,
            keyId: credentials.oracleVaultKeyId,
            secretName,
            vaultId,
            secretContent,
          }
        : { secretContent };
    const url =
      existing === undefined
        ? `${endpoint}/${VAULT_API_VERSION}/secrets`
        : `${endpoint}/${VAULT_API_VERSION}/secrets/${encodeURIComponent(existing)}`;
    const response = await this.signed(
      existing === undefined ? 'POST' : 'PUT',
      url,
      JSON.stringify(body),
      credentials,
    );
    const secret = await jsonResult<Secret>(response, 'OCI Vault secret write');
    if (typeof secret.id !== 'string' || secret.id === '') {
      throw new Error('OCI Vault did not return the written secret id');
    }
    return { secretId: secret.id };
  }

  /**
   * Replaces the Credentials file with the Vault secret `secretId`.
   *
   * The stored content must decode (with `CONTROL_MASTER_KEY`, when the file
   * is encrypted) to a JSON object; anything else is rejected and the file is
   * left untouched. A valid document is written atomically (temp file plus
   * rename, mode 0600).
   */
  async restore({
    secretId,
    account,
  }: {
    secretId: string;
    account?: AccountName;
  }): Promise<{ restored: true }> {
    const credentials = this.credentials.get(PROVIDER, CAPABILITY, account);
    requireCredentials(credentials, PROVIDER, CAPABILITY, [
      ...SIGNATURE_FIELDS,
      'oracleVaultManagementEndpoint',
    ]);
    const endpoint = trimEndpoint(credentials.oracleVaultManagementEndpoint);
    const url = new URL(
      `${endpoint}/${VAULT_API_VERSION}/secretBundles/${encodeURIComponent(secretId)}`,
    );
    url.searchParams.set('stage', 'LATEST');
    const response = await ociGet(this.fetchImpl, url.toString(), signatureOf(credentials));
    const bundle = await jsonResult<SecretBundle>(response, 'OCI Vault secret read');
    const content = bundle.secretBundleContent?.content;
    if (typeof content !== 'string' || content === '') {
      throw new Error(`OCI Vault secret ${secretId} has no content`);
    }
    const key = masterKey();
    const document = decodeSecretDocument(Buffer.from(content, 'base64').toString('utf8'), key);
    if (!isRecord(document)) {
      throw new Error(`OCI Vault secret ${secretId} does not hold a Credentials document`);
    }
    writeCredentialsFile(credentialsFilePath(), document, key);
    return { restored: true };
  }

  /** The id of the Vault secret named `name`, or undefined when it does not exist. */
  private async findSecret(
    endpoint: string,
    credentials: Credentials,
    query: { compartmentId: string; name: string; vaultId: string },
  ): Promise<string | undefined> {
    const url = new URL(`${endpoint}/${VAULT_API_VERSION}/secrets`);
    url.searchParams.set('compartmentId', query.compartmentId);
    url.searchParams.set('name', query.name);
    url.searchParams.set('vaultId', query.vaultId);
    const response = await ociGet(this.fetchImpl, url.toString(), signatureOf(credentials));
    const page = await jsonResult<SecretPage>(response, 'OCI Vault secret lookup');
    return page.items?.find(
      (item) => item.secretName === query.name && typeof item.id === 'string' && item.id !== '',
    )?.id;
  }

  /** One signed POST or PUT with a JSON body. */
  private async signed(
    method: 'POST' | 'PUT',
    url: string,
    body: string,
    credentials: Credentials,
  ): Promise<Response> {
    const target = new URL(url);
    const { headers } = signRequest({
      method,
      url: target,
      body,
      keyId: [
        credentials.oracleOcid,
        credentials.oracleUserOcid,
        credentials.oracleFingerprint,
      ].join('/'),
      privateKey: credentials.oraclePrivateKey.replace(/\\n/gu, '\n'),
    });
    return this.fetchImpl(target.toString(), { method, headers, body });
  }
}

/** The signature credentials of one Account: OCI reads what is present. */
function signatureOf(credentials: Credentials): {
  oracleOcid: string;
  oracleUserOcid?: string;
  oracleFingerprint?: string;
  oraclePrivateKey: string;
  oracleRegion?: string;
} {
  return {
    oracleOcid: credentials.oracleOcid,
    oracleUserOcid: credentials.oracleUserOcid,
    oracleFingerprint: credentials.oracleFingerprint,
    oraclePrivateKey: credentials.oraclePrivateKey,
    oracleRegion: credentials.oracleRegion,
  };
}

/** The endpoint without a trailing slash, so path joins stay exact. */
function trimEndpoint(endpoint: string): string {
  return endpoint.replace(/\/+$/u, '');
}

/** The Credentials file as raw text; its content is the backup, so it is never echoed. */
function readCredentialsText(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read the Credentials file ${filePath}: ${reason}`);
  }
}

/** Write the Credentials document atomically: temp file plus rename, always mode 0600. */
function writeCredentialsFile(
  filePath: string,
  document: Record<string, unknown>,
  key?: string,
): void {
  const text = encodeSecretDocument(document, key);
  mkdirSync(dirname(filePath), { recursive: true });
  const temp = `${filePath}.tmp`;
  try {
    writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600 });
    renameSync(temp, filePath);
  } finally {
    rmSync(temp, { force: true });
  }
  // A rename keeps the temp file's mode, but an existing file may have had a
  // wider one; a secrets file must always end up 0600.
  chmodSync(filePath, 0o600);
}
