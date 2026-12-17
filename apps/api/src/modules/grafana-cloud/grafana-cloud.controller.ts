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
  GrafanaCloudAccountSummary,
  GrafanaCloudActionResult,
  GrafanaCloudActionRequest,
  GrafanaCloudConnectionReport,
  GrafanaCloudConnectRequest,
  GrafanaCloudInventoryReport,
  GrafanaCloudResourceDetail,
  GrafanaCloudService,
  GrafanaCloudVerification,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { auditActor } from '../../platform/identity/principal';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { GrafanaCloudAccountDocument } from './account';
import { GrafanaCloudConnectionService } from './connection-service';
import { GrafanaCloudConnectionStore } from './connection-store';
import { GrafanaCloudApiError, GrafanaCloudConnectionError } from './errors';
import { GrafanaCloudActions } from './products/actions';
import { GrafanaCloudDetailService } from './products/detail';
import { GrafanaCloudInventoryService } from './products/inventory';

const SERVICES: readonly GrafanaCloudService[] = ['stacks'];

/**
 * `/settings/grafana-cloud-connection`: the Grafana Cloud Account surface of
 * the signed-in operator's Workspace.
 *
 * The token and organization are written and summarized per Account; no
 * answer echoes the token. Verify is a bounded stack read proving both.
 */
@Controller('settings/grafana-cloud-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class GrafanaCloudConnectionController {
  constructor(
    private readonly connection: GrafanaCloudConnectionService,
    private readonly store: GrafanaCloudConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<GrafanaCloudConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<GrafanaCloudAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** A bounded read proving the token and organization, with failures classified. */
  @Get('verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Query('account') account?: string): Promise<GrafanaCloudVerification> {
    const document = await this.require(account);
    try {
      return await this.connection.verify(document);
    } catch (error) {
      throw grafanaCloudConnectionError(error);
    }
  }

  /** Connect one Account: the token plus the organization it is used for. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<GrafanaCloudAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as GrafanaCloudConnectRequest;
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
      throw grafanaCloudConnectionError(error);
    }
  }

  /** Point an Account's reads at another organization. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<GrafanaCloudAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw grafanaCloudConnectionError(error);
    }
  }

  private async require(account: string | undefined) {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Grafana Cloud account.');
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown Grafana Cloud account.');
    return document;
  }

  private write(document: GrafanaCloudAccountDocument) {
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
 * `/grafana-cloud/products`: the Grafana Cloud inventory, one stack's detail
 * and the provider-owned actions for one Workspace.
 *
 * The baseline serves stack inventory only, so the actions endpoint answers
 * the configuration-only operations as unsupported rather than pretending a
 * contract exists.
 */
@Controller('grafana-cloud/products')
@UseGuards(TenantGuard, OperatorGuard)
export class GrafanaCloudProductsController {
  constructor(
    private readonly store: GrafanaCloudConnectionStore,
    private readonly inventoryService: GrafanaCloudInventoryService,
    private readonly detailService: GrafanaCloudDetailService,
    private readonly actionsService: GrafanaCloudActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<GrafanaCloudInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document, readService(service));
    } catch (error) {
      throw grafanaCloudConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<GrafanaCloudResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id, readService(service));
    } catch (error) {
      throw grafanaCloudConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<GrafanaCloudActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter a Grafana Cloud action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actionsService.act(document, input as unknown as GrafanaCloudActionRequest);
    } catch (error) {
      throw grafanaCloudConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<GrafanaCloudAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Grafana Cloud account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown Grafana Cloud account.');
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

function readService(value: string | undefined): GrafanaCloudService | undefined {
  if (value === undefined || value === '') return undefined;
  if (!SERVICES.includes(value as GrafanaCloudService))
    throw new BadRequestException('Unknown Grafana Cloud service.');
  return value as GrafanaCloudService;
}

/** Map a connection failure to its HTTP answer without leaking credentials. */
export function grafanaCloudConnectionError(error: unknown): Error {
  if (error instanceof GrafanaCloudConnectionError) return new BadRequestException(error.message);
  if (error instanceof GrafanaCloudApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`Grafana Cloud rejected the credentials: ${error.message}`);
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
