import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import type {
  SupabaseAccountSummary,
  SupabaseConnectionReport,
  SupabaseConnectRequest,
  SupabaseVerification,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { auditActor } from '../../platform/identity/principal';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import { SupabaseConnectionService } from './connection-service';
import { SupabaseConnectionStore } from './connection-store';
import { SupabaseApiError, SupabaseConnectionError } from './errors';

/**
 * `/settings/supabase-connection`: the Supabase Account surface of the
 * signed-in operator's Workspace.
 *
 * The management token, the project scope and the optional storage key are
 * written and summarized per Account; no answer echoes a secret.
 */
@Controller('settings/supabase-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class SupabaseConnectionController {
  constructor(
    private readonly connection: SupabaseConnectionService,
    private readonly store: SupabaseConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<SupabaseConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<SupabaseAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** A bounded read proving the token and the project scope. */
  @Get('verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Query('account') account?: string): Promise<SupabaseVerification> {
    const document = await this.require(account);
    try {
      return await this.connection.verify(document);
    } catch (error) {
      throw supabaseConnectionError(error);
    }
  }

  /** Connect one Account: the access token, the project reference and an optional storage key. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<SupabaseAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as SupabaseConnectRequest;
    const existing = await this.store.read(
      this.tenant().workspace.id,
      request.account,
      this.actor(),
    );
    try {
      const result = this.connection.connect(existing, request);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw supabaseConnectionError(error);
    }
  }

  /** Narrow an Account's reads to one project or organization. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<SupabaseAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw supabaseConnectionError(error);
    }
  }

  /** Replace only the storage data-plane key of one Account. */
  @Put('accounts/:account/storage')
  @Header('Cache-Control', 'private, no-store')
  async setStorage(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<SupabaseAccountSummary> {
    const document = await this.require(account);
    if (!isRecord(input)) throw new BadRequestException('Enter the storage service key.');
    try {
      const result = this.connection.setStorageKey(document, input.storageServiceKey);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw supabaseConnectionError(error);
    }
  }

  /** Forget the storage key; the management token still reads. */
  @Delete('accounts/:account/storage')
  @Header('Cache-Control', 'private, no-store')
  async clearStorage(@Param('account') account: string): Promise<SupabaseAccountSummary> {
    const document = await this.require(account);
    const result = this.connection.clearStorageKey(document);
    await this.write(result.document);
    return result.status;
  }

  private async require(account: string | undefined) {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Supabase account.');
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown Supabase account.');
    return document;
  }

  private write(document: Parameters<SupabaseConnectionStore['write']>[1]) {
    return this.store.write(this.tenant().workspace.id, document, this.actor());
  }

  private actor() {
    return auditActor(this.operator());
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

/** Map a connection failure to its HTTP answer without leaking credentials. */
export function supabaseConnectionError(error: unknown): Error {
  if (error instanceof SupabaseConnectionError) return new BadRequestException(error.message);
  if (error instanceof SupabaseApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`Supabase rejected the credentials: ${error.message}`);
      case 'forbidden':
        return new BadRequestException(error.message);
      case 'rate-limited':
        return new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      case 'timeout':
        return new HttpException(error.message, HttpStatus.GATEWAY_TIMEOUT);
      case 'malformed':
      case 'upstream':
      case 'network':
        return new BadGatewayException(error.message);
    }
  }
  return error instanceof Error ? error : new Error(String(error));
}
