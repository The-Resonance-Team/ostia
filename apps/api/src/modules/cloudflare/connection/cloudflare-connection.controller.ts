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
import { OperatorGuard, TenantGuard } from '../../../platform/identity/guards';
import { auditActor } from '../../../platform/identity/principal';
import {
  RequestContext,
  type RequestContextValue,
} from '../../../platform/identity/request-context';
import { isRecord } from '../../../record';
import { cloudflareAccountIdPattern } from './account';
import { CloudflareConnectionService } from './connection-service';
import { CloudflareConnectionStore } from './connection-store';
import { CloudflareConnectionError } from './errors';
import { CloudflareApiError } from './http';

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
    private readonly store: CloudflareConnectionStore,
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
      await this.store.write(
        this.tenant().workspace.id,
        result.connection,
        auditActor(this.operator()),
      );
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
      await this.store.write(
        this.tenant().workspace.id,
        result.connection,
        auditActor(this.operator()),
      );
      return result.status;
    } catch (error) {
      throw connectionError(error);
    }
  }

  private read() {
    return this.store.read(this.tenant().workspace.id, auditActor(this.operator()));
  }

  private savedTokens(stored: Awaited<ReturnType<CloudflareConnectionStore['read']>>) {
    return this.store.savedTokens(this.tenant().workspace.id, auditActor(this.operator()), stored);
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
