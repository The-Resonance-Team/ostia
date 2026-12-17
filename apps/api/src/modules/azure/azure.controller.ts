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
  AzureAccountSummary,
  AzureActionResult,
  AzureActionRequest,
  AzureConnectionReport,
  AzureConnectRequest,
  AzureInventoryReport,
  AzureResourceDetail,
  AzureService,
  AzureVerification,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { auditActor } from '../../platform/identity/principal';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { AzureAccountDocument } from './account';
import { AzureConnectionService } from './connection-service';
import { AzureConnectionStore } from './connection-store';
import { AzureApiError, AzureConnectionError } from './errors';
import { AzureActions } from './products/actions';
import { AzureDetailService } from './products/detail';
import { AzureInventoryService } from './products/inventory';

const SERVICES: readonly AzureService[] = ['compute', 'ai'];

/**
 * `/settings/azure-connection`: the Azure Account surface of the signed-in
 * operator's Workspace.
 *
 * The client secret is written and summarized per Account; no answer echoes
 * it. Verify acquires a token and reads one bounded ARM page.
 */
@Controller('settings/azure-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class AzureConnectionController {
  constructor(
    private readonly connection: AzureConnectionService,
    private readonly store: AzureConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<AzureConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<AzureAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** A bounded read proving the principal and scope, with the failure classified. */
  @Get('verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Query('account') account?: string): Promise<AzureVerification> {
    const document = await this.require(account);
    try {
      return await this.connection.verify(document);
    } catch (error) {
      throw azureConnectionError(error);
    }
  }

  /** Connect one Account: the service principal plus the tenant/subscription scope. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<AzureAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as AzureConnectRequest;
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
      throw azureConnectionError(error);
    }
  }

  /** Change the tenant/subscription an Account's reads are bound to. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<AzureAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw azureConnectionError(error);
    }
  }

  private async require(account: string | undefined) {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose an Azure account.');
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown Azure account.');
    return document;
  }

  private write(document: AzureAccountDocument) {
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
 * `/azure/products`: the ARM inventory, one resource's detail and the
 * provider-owned actions for one Workspace.
 *
 * Every baseline write handler is configuration-only, so the actions endpoint
 * answers them as unsupported rather than pretending a contract exists.
 */
@Controller('azure/products')
@UseGuards(TenantGuard, OperatorGuard)
export class AzureProductsController {
  constructor(
    private readonly store: AzureConnectionStore,
    private readonly inventoryService: AzureInventoryService,
    private readonly detailService: AzureDetailService,
    private readonly actionsService: AzureActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<AzureInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document, readService(service));
    } catch (error) {
      throw azureConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<AzureResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id, readService(service));
    } catch (error) {
      throw azureConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<AzureActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter an Azure action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actionsService.act(document, input as unknown as AzureActionRequest);
    } catch (error) {
      throw azureConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<AzureAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose an Azure account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown Azure account.');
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

function readService(value: string | undefined): AzureService | undefined {
  if (value === undefined || value === '') return undefined;
  if (!SERVICES.includes(value as AzureService))
    throw new BadRequestException('Unknown Azure service.');
  return value as AzureService;
}

/** Map a connection failure to its HTTP answer without leaking credentials. */
export function azureConnectionError(error: unknown): Error {
  if (error instanceof AzureConnectionError) return new BadRequestException(error.message);
  if (error instanceof AzureApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`Azure rejected the credentials: ${error.message}`);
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
