import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isAccountName } from '../credentials/credentials';
import { CredentialsVault, DEFAULT_VAULT_SECRET_NAME } from './credentials-vault';

/** The body of `POST /settings/credentials/backup`. */
export type VaultBackupRequest = {
  readonly account?: string;
  readonly secretName?: string;
};

/** The body of `POST /settings/credentials/restore`. */
export type VaultRestoreRequest = {
  readonly account?: string;
  readonly secretId: string;
};

/**
 * `POST /settings/credentials/backup` and `/restore`: the Credentials file
 * copied to and from OCI Vault, so a lost local file is recoverable.
 *
 * Neither route ever answers the content: a backup answers the secret id and
 * a restore `{ restored: true }`. A missing Credential is a 503 naming the
 * field; a Vault HTTP error is a 502 carrying the status and OCI's message.
 */
@Controller('settings/credentials')
export class CredentialsVaultController {
  constructor(private readonly vault: CredentialsVault) {}

  @Post('backup')
  @HttpCode(200)
  async backup(@Body() body: VaultBackupRequest): Promise<{ secretId: string }> {
    assertAccount(body?.account);
    if (
      body?.secretName !== undefined &&
      (typeof body.secretName !== 'string' || body.secretName.trim() === '')
    ) {
      throw new BadRequestException('secretName must be a non-empty string');
    }
    try {
      return await this.vault.backup({
        account: body?.account,
        secretName: body?.secretName ?? DEFAULT_VAULT_SECRET_NAME,
      });
    } catch (error) {
      throw vaultError(error);
    }
  }

  @Post('restore')
  @HttpCode(200)
  async restore(@Body() body: VaultRestoreRequest): Promise<{ restored: true }> {
    assertAccount(body?.account);
    if (typeof body?.secretId !== 'string' || body.secretId.trim() === '') {
      throw new BadRequestException('secretId must be a non-empty string');
    }
    try {
      return await this.vault.restore({ account: body.account, secretId: body.secretId });
    } catch (error) {
      throw vaultError(error);
    }
  }
}

function assertAccount(account: unknown): void {
  if (account !== undefined && !isAccountName(account)) {
    throw new BadRequestException(
      'account must be a non-empty label of at most 64 characters, other than "__meta"',
    );
  }
}

/**
 * The HTTP answer for a Vault failure.
 *
 * An unconfigured Provider is a configuration state (503); every other
 * failure - including a Vault HTTP error whose message keeps its status and
 * OCI message - is an upstream fault (502).
 */
function vaultError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/is not configured/u.test(message)) return new ServiceUnavailableException(message);
  return new BadGatewayException(message);
}
