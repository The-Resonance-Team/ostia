import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpException,
  HttpStatus,
  Patch,
  Put,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type {
  CloudflareConnectRequest,
  CloudflareConnectionReport,
  CloudflarePrimaryRequest,
} from '@ostia/contracts';
import { DEFAULT_ACCOUNT } from '../../../credentials/credentials';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../../platform/credentials/credential-store';
import { OperatorGuard, TenantGuard } from '../../../platform/identity/guards';
import { auditActor } from '../../../platform/identity/principal';
import {
  RequestContext,
  type RequestContextValue,
} from '../../../platform/identity/request-context';
import { isRecord } from '../../../record';
import { cloudflareAccountIdPattern } from './account';
import { CloudflareConnectionService } from './connection-service';
import { CloudflareConnectionError } from './errors';
import { CloudflareApiError } from './http';
import {
  EMPTY_CLOUDFLARE_CONNECTION,
  cloudflareConnectionField,
  parseCloudflareConnection,
  serializeCloudflareConnection,
  type CloudflareStoredConnection,
} from './token';

const PROVIDER = 'cloudflare';
const CAPABILITY = 'storage';
const ACCOUNT = DEFAULT_ACCOUNT;
const TOKEN_FIELD = 'cloudflareApiToken';

/**
 * `/settings/cloudflare-connection`: the Cloudflare token connection for the
 * signed-in operator of this host's Workspace.
 *
 * The shared connection document lives in the encrypted Credential store, so a
 * token is written once and never returned. Responses are status only: token
 * summaries, account bindings and check evidence.
 */
@Controller('settings/cloudflare-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class CloudflareConnectionController {
  constructor(
    private readonly connection: CloudflareConnectionService,
    private readonly credentials: CredentialStore,
    private readonly context: RequestContext,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async status(): Promise<CloudflareConnectionReport> {
    const stored = await this.read();
    const saved = await this.savedTokens(stored);
    return this.connection.status(stored, {
      ...(saved.length > 0 && { canImportSavedToken: true }),
    });
  }

  @Put()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<CloudflareConnectionReport> {
    if (
      !isRecord(input) ||
      (input.importSavedToken !== undefined && input.importSavedToken !== true) ||
      (input.importSavedToken === true && input.token !== undefined) ||
      (input.token !== undefined &&
        (typeof input.token !== 'string' || !/^[A-Za-z0-9_-]{16,512}$/u.test(input.token)))
    )
      throw new BadRequestException('Enter a valid Cloudflare User API token');
    const stored = await this.read();
    const request = input as CloudflareConnectRequest;
    try {
      const saved = request.importSavedToken ? await this.savedTokens(stored) : [];
      const result = await this.connection.connect(stored, request, saved);
      await this.write(result.connection);
      return result.status;
    } catch (error) {
      throw connectionError(error);
    }
  }

  @Patch()
  @Header('Cache-Control', 'private, no-store')
  async primary(@Body() input: unknown): Promise<CloudflareConnectionReport> {
    if (
      !isRecord(input) ||
      typeof input.tokenId !== 'string' ||
      typeof input.accountId !== 'string' ||
      !cloudflareAccountIdPattern.test(input.accountId)
    )
      throw new BadRequestException('Select a primary Cloudflare account.');
    const request = input as CloudflarePrimaryRequest;
    const stored = await this.read();
    try {
      const result = this.connection.setPrimary(
        stored,
        request.tokenId,
        request.accountId.toLowerCase(),
      );
      await this.write(result.connection);
      return result.status;
    } catch (error) {
      throw connectionError(error);
    }
  }

  private address(): CredentialAddress {
    return {
      workspaceId: this.tenant().workspace.id,
      provider: PROVIDER,
      account: ACCOUNT,
      capability: CAPABILITY,
      field: cloudflareConnectionField,
    };
  }

  private async read(): Promise<CloudflareStoredConnection> {
    try {
      const value = await this.credentials.read(this.address(), auditActor(this.operator()));
      return value === undefined ? EMPTY_CLOUDFLARE_CONNECTION : parseCloudflareConnection(value);
    } catch (error) {
      if (error instanceof Error && /Invalid shared Cloudflare connection/u.test(error.message))
        throw new BadRequestException(error.message);
      throw error;
    }
  }

  private async write(connection: CloudflareStoredConnection): Promise<void> {
    await this.credentials.put(
      this.address(),
      serializeCloudflareConnection(connection),
      auditActor(this.operator()),
    );
  }

  /** Stored token fields that are not part of the shared connection yet. */
  private async savedTokens(connection: CloudflareStoredConnection): Promise<string[]> {
    const known = new Set(connection.tokens.map(({ token }) => token));
    const workspaceId = this.tenant().workspace.id;
    const actor = auditActor(this.operator());
    const rows = await this.credentials.list(workspaceId);
    const values: string[] = [];
    for (const row of rows) {
      if (row.provider !== PROVIDER || row.field !== TOKEN_FIELD) continue;
      const value = await this.credentials.read(
        {
          workspaceId,
          provider: row.provider,
          account: row.account,
          capability: row.capability,
          field: row.field,
        },
        actor,
      );
      if (value !== undefined && value !== '' && !known.has(value)) values.push(value);
    }
    return [...new Set(values)];
  }

  private tenant(): Extract<RequestContextValue, { kind: 'tenant' }> {
    return this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>;
  }

  private operator() {
    const principal = this.tenant().principal;
    if (principal?.kind !== 'operator_user')
      throw new Error('OperatorGuard admitted a non-operator');
    return principal;
  }
}

/** Map a connection failure to its HTTP answer without leaking a token. */
function connectionError(error: unknown): Error {
  if (error instanceof CloudflareConnectionError) return new BadRequestException(error.message);
  if (error instanceof CloudflareApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new UnauthorizedException(error.message);
      case 'forbidden':
        return new ForbiddenException(error.message);
      case 'rate-limited':
        return new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      case 'no-accounts':
        return new BadRequestException(error.message);
      default:
        return new BadGatewayException(error.message);
    }
  }
  return error instanceof Error ? error : new Error(String(error));
}
