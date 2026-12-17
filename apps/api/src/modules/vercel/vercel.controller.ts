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
  VercelAccountSummary,
  VercelActionResult,
  VercelActionRequest,
  VercelConnectionReport,
  VercelConnectRequest,
  VercelInventoryReport,
  VercelResourceDetail,
  VercelService,
  VercelVerification,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { auditActor } from '../../platform/identity/principal';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { VercelAccountDocument } from './account';
import { VercelConnectionService } from './connection-service';
import { VercelConnectionStore } from './connection-store';
import { VercelApiError, VercelConnectionError } from './errors';
import { VercelActions } from './products/actions';
import { VercelDetailService } from './products/detail';
import { VercelInventoryService } from './products/inventory';

const SERVICES: readonly VercelService[] = ['deployments', 'notifications', 'observability'];

/**
 * `/settings/vercel-connection`: the Vercel Account surface of the signed-in
 * operator's Workspace.
 *
 * The access token is written and summarized per Account; no answer echoes
 * it. Verify is a bounded deployment read that proves the token and scope.
 */
@Controller('settings/vercel-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class VercelConnectionController {
  constructor(
    private readonly connection: VercelConnectionService,
    private readonly store: VercelConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<VercelConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<VercelAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** A bounded read proving the token and scope, with the failure classified. */
  @Get('verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Query('account') account?: string): Promise<VercelVerification> {
    const document = await this.require(account);
    try {
      return await this.connection.verify(document);
    } catch (error) {
      throw vercelConnectionError(error);
    }
  }

  /** Connect one Account: the access token plus the optional team/project scope. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<VercelAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as VercelConnectRequest;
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
      throw vercelConnectionError(error);
    }
  }

  /** Narrow an Account's reads to one team or project. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<VercelAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw vercelConnectionError(error);
    }
  }

  private async require(account: string | undefined) {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Vercel account.');
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown Vercel account.');
    return document;
  }

  private write(document: VercelAccountDocument) {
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
 * `/vercel/products`: the Vercel inventory, one resource's detail and the
 * provider-owned actions for one Workspace.
 *
 * The baseline serves deployment inventory only, so the actions endpoint
 * answers the configuration-only operations as unsupported rather than
 * pretending a contract exists.
 */
@Controller('vercel/products')
@UseGuards(TenantGuard, OperatorGuard)
export class VercelProductsController {
  constructor(
    private readonly store: VercelConnectionStore,
    private readonly inventoryService: VercelInventoryService,
    private readonly detailService: VercelDetailService,
    private readonly actionsService: VercelActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<VercelInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document, readService(service));
    } catch (error) {
      throw vercelConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<VercelResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id, readService(service));
    } catch (error) {
      throw vercelConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<VercelActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter a Vercel action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actionsService.act(document, input as unknown as VercelActionRequest);
    } catch (error) {
      throw vercelConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<VercelAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Vercel account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown Vercel account.');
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

function readService(value: string | undefined): VercelService | undefined {
  if (value === undefined || value === '') return undefined;
  if (!SERVICES.includes(value as VercelService))
    throw new BadRequestException('Unknown Vercel service.');
  return value as VercelService;
}

/** Map a connection failure to its HTTP answer without leaking credentials. */
export function vercelConnectionError(error: unknown): Error {
  if (error instanceof VercelConnectionError) return new BadRequestException(error.message);
  if (error instanceof VercelApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`Vercel rejected the credentials: ${error.message}`);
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
