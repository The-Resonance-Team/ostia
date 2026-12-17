import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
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
  TursoAccountSummary,
  TursoConnectionReport,
  TursoConnectRequest,
  TursoVerification,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { auditActor } from '../../platform/identity/principal';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import { TursoConnectionService } from './connection-service';
import { TursoConnectionStore } from './connection-store';
import { TursoApiError, TursoConnectionError } from './errors';

/**
 * `/settings/turso-connection`: the Turso Account surface of the signed-in
 * operator's Workspace.
 *
 * The platform token is written and summarized per Account; no answer echoes
 * it. Verify is a bounded organization read that proves the token and scope.
 */
@Controller('settings/turso-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class TursoConnectionController {
  constructor(
    private readonly connection: TursoConnectionService,
    private readonly store: TursoConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<TursoConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<TursoAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** A bounded read proving the token and scope, with the failure classified. */
  @Get('verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Query('account') account?: string): Promise<TursoVerification> {
    const document = await this.require(account);
    try {
      return await this.connection.verify(document);
    } catch (error) {
      throw tursoConnectionError(error);
    }
  }

  /** Connect one Account: the platform token plus an optional read scope. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<TursoAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as TursoConnectRequest;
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
      throw tursoConnectionError(error);
    }
  }

  /** Narrow an Account's reads to one organization or group. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<TursoAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw tursoConnectionError(error);
    }
  }

  private async require(account: string | undefined) {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Turso account.');
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown Turso account.');
    return document;
  }

  private write(document: Parameters<TursoConnectionStore['write']>[1]) {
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

/** Map a connection failure to its HTTP answer without leaking the token. */
export function tursoConnectionError(error: unknown): Error {
  if (error instanceof TursoConnectionError) return new BadRequestException(error.message);
  if (error instanceof TursoApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`Turso rejected the credentials: ${error.message}`);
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
