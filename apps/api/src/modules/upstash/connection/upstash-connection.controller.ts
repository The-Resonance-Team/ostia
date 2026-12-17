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
  UseGuards,
} from '@nestjs/common';
import type {
  UpstashAccountSummary,
  UpstashConnectionReport,
  UpstashConnectRequest,
  UpstashDataCredentialRequest,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../../platform/identity/guards';
import { auditActor } from '../../../platform/identity/principal';
import {
  RequestContext,
  type RequestContextValue,
} from '../../../platform/identity/request-context';
import { isRecord } from '../../../record';
import { UpstashConnectionService } from './connection-service';
import { UpstashConnectionStore } from './connection-store';
import { UpstashApiError, UpstashConnectionError } from './errors';

/**
 * `/settings/upstash-connection`: the Upstash Account surface of the signed-in
 * operator's Workspace.
 *
 * The management key and the Redis REST token are written and summarized
 * apart: a data-plane update never needs the management key, and no answer
 * echoes either secret.
 */
@Controller('settings/upstash-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class UpstashConnectionController {
  constructor(
    private readonly connection: UpstashConnectionService,
    private readonly store: UpstashConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<UpstashConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<UpstashAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** Connect one Account: management credentials plus an optional data plane. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<UpstashAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as UpstashConnectRequest;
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
      throw connectionError(error);
    }
  }

  /** Replace only the data-plane credentials of one Account. */
  @Put('accounts/:account/data')
  @Header('Cache-Control', 'private, no-store')
  async setData(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<UpstashAccountSummary> {
    const document = await this.require(account);
    if (!isRecord(input)) throw new BadRequestException('Enter the database URL and token.');
    try {
      const result = this.connection.setData(document, {
        ...(input as unknown as UpstashDataCredentialRequest),
        account,
      });
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** Forget the data-plane credentials; the management plane still reads. */
  @Delete('accounts/:account/data')
  @Header('Cache-Control', 'private, no-store')
  async clearData(@Param('account') account: string): Promise<UpstashAccountSummary> {
    const document = await this.require(account);
    const result = this.connection.clearData(document);
    await this.write(result.document);
    return result.status;
  }

  /** Narrow the data-plane reads to one database or region. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<UpstashAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw connectionError(error);
    }
  }

  private async require(account: string) {
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown Upstash account.');
    return document;
  }

  private write(document: Parameters<UpstashConnectionStore['write']>[1]) {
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
export function connectionError(error: unknown): Error {
  if (error instanceof UpstashConnectionError) return new BadRequestException(error.message);
  if (error instanceof UpstashApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`Upstash rejected the credentials: ${error.message}`);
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
