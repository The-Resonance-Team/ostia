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
  GoogleCloudAccountSummary,
  GoogleCloudActionResult,
  GoogleCloudActionRequest,
  GoogleCloudConnectionReport,
  GoogleCloudConnectRequest,
  GoogleCloudInventoryReport,
  GoogleCloudResourceDetail,
  GoogleCloudService,
  GoogleCloudVerification,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { auditActor } from '../../platform/identity/principal';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { GoogleCloudAccountDocument } from './account';
import { GoogleCloudConnectionService } from './connection-service';
import { GoogleCloudConnectionStore } from './connection-store';
import { GoogleCloudApiError, GoogleCloudConnectionError } from './errors';
import { GoogleCloudActions } from './products/actions';
import { GoogleCloudDetailService } from './products/detail';
import { GoogleCloudInventoryService } from './products/inventory';

const SERVICES: readonly GoogleCloudService[] = [
  'compute',
  'storage',
  'database',
  'queue',
  'ai',
  'monitoring',
];

/**
 * `/settings/google-cloud-connection`: the Google Cloud Account surface of the
 * signed-in operator's Workspace.
 *
 * The service account key is written and summarized per Account; no answer
 * echoes it. Verify signs a JWT and reads one bounded asset page.
 */
@Controller('settings/google-cloud-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class GoogleCloudConnectionController {
  constructor(
    private readonly connection: GoogleCloudConnectionService,
    private readonly store: GoogleCloudConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<GoogleCloudConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<GoogleCloudAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** A bounded read proving the key and scope, with the failure classified. */
  @Get('verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Query('account') account?: string): Promise<GoogleCloudVerification> {
    const document = await this.require(account);
    try {
      return await this.connection.verify(document);
    } catch (error) {
      throw googleCloudConnectionError(error);
    }
  }

  /** Connect one Account: the service account JSON plus the read scope. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<GoogleCloudAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as GoogleCloudConnectRequest;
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
      throw googleCloudConnectionError(error);
    }
  }

  /** Narrow an Account's reads to one project or organization. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<GoogleCloudAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw googleCloudConnectionError(error);
    }
  }

  private async require(account: string | undefined) {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Google Cloud account.');
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown Google Cloud account.');
    return document;
  }

  private write(document: GoogleCloudAccountDocument) {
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
 * `/google-cloud/products`: the Cloud Asset inventory, one asset's detail and
 * the provider-owned actions for one Workspace.
 *
 * Every baseline write handler is configuration-only, so the actions endpoint
 * answers them as unsupported rather than pretending a contract exists.
 */
@Controller('google-cloud/products')
@UseGuards(TenantGuard, OperatorGuard)
export class GoogleCloudProductsController {
  constructor(
    private readonly store: GoogleCloudConnectionStore,
    private readonly inventoryService: GoogleCloudInventoryService,
    private readonly detailService: GoogleCloudDetailService,
    private readonly actionsService: GoogleCloudActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<GoogleCloudInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document, readService(service));
    } catch (error) {
      throw googleCloudConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<GoogleCloudResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id, readService(service));
    } catch (error) {
      throw googleCloudConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<GoogleCloudActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter a Google Cloud action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actionsService.act(document, input as unknown as GoogleCloudActionRequest);
    } catch (error) {
      throw googleCloudConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<GoogleCloudAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Google Cloud account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown Google Cloud account.');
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

function readService(value: string | undefined): GoogleCloudService | undefined {
  if (value === undefined || value === '') return undefined;
  if (!SERVICES.includes(value as GoogleCloudService))
    throw new BadRequestException('Unknown Google Cloud service.');
  return value as GoogleCloudService;
}

/** Map a connection failure to its HTTP answer without leaking credentials. */
export function googleCloudConnectionError(error: unknown): Error {
  if (error instanceof GoogleCloudConnectionError) return new BadRequestException(error.message);
  if (error instanceof GoogleCloudApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`Google Cloud rejected the credentials: ${error.message}`);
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
