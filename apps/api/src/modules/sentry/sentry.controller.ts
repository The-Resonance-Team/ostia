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
  SentryAccountSummary,
  SentryActionResult,
  SentryActionRequest,
  SentryConnectionReport,
  SentryConnectRequest,
  SentryInventoryReport,
  SentryResourceDetail,
  SentryService,
  SentryVerification,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { auditActor } from '../../platform/identity/principal';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { SentryAccountDocument } from './account';
import { SentryConnectionService } from './connection-service';
import { SentryConnectionStore } from './connection-store';
import { SentryApiError, SentryConnectionError } from './errors';
import { SentryActions } from './products/actions';
import { SentryDetailService } from './products/detail';
import { SentryInventoryService } from './products/inventory';

const SERVICES: readonly SentryService[] = ['projects'];

/**
 * `/settings/sentry-connection`: the Sentry Account surface of the signed-in
 * operator's Workspace.
 *
 * The auth token is written and summarized per Account; no answer echoes it.
 * Verify is a bounded organization read that proves the token and scope.
 */
@Controller('settings/sentry-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class SentryConnectionController {
  constructor(
    private readonly connection: SentryConnectionService,
    private readonly store: SentryConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<SentryConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<SentryAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** A bounded read proving the token and scope, with the failure classified. */
  @Get('verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Query('account') account?: string): Promise<SentryVerification> {
    const document = await this.require(account);
    try {
      return await this.connection.verify(document);
    } catch (error) {
      throw sentryConnectionError(error);
    }
  }

  /** Connect one Account: the auth token plus the optional organization scope. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<SentryAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as SentryConnectRequest;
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
      throw sentryConnectionError(error);
    }
  }

  /** Narrow an Account's reads to one organization. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<SentryAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw sentryConnectionError(error);
    }
  }

  private async require(account: string | undefined) {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Sentry account.');
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown Sentry account.');
    return document;
  }

  private write(document: SentryAccountDocument) {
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

/**
 * `/sentry/products`: the Sentry inventory, one project's detail and the
 * provider-owned actions for one Workspace.
 *
 * The baseline serves project inventory only, so the actions endpoint answers
 * the configuration-only operations as unsupported rather than pretending a
 * contract exists.
 */
@Controller('sentry/products')
@UseGuards(TenantGuard, OperatorGuard)
export class SentryProductsController {
  constructor(
    private readonly store: SentryConnectionStore,
    private readonly inventoryService: SentryInventoryService,
    private readonly detailService: SentryDetailService,
    private readonly actionsService: SentryActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<SentryInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document, readService(service));
    } catch (error) {
      throw sentryConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<SentryResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id, readService(service));
    } catch (error) {
      throw sentryConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<SentryActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter a Sentry action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actionsService.act(document, input as unknown as SentryActionRequest);
    } catch (error) {
      throw sentryConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<SentryAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Sentry account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown Sentry account.');
    return document;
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

function readService(value: string | undefined): SentryService | undefined {
  if (value === undefined || value === '') return undefined;
  if (!SERVICES.includes(value as SentryService))
    throw new BadRequestException('Unknown Sentry service.');
  return value as SentryService;
}

/** Map a connection failure to its HTTP answer without leaking credentials. */
export function sentryConnectionError(error: unknown): Error {
  if (error instanceof SentryConnectionError) return new BadRequestException(error.message);
  if (error instanceof SentryApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`Sentry rejected the credentials: ${error.message}`);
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
