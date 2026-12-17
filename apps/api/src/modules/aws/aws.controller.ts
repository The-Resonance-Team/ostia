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
  AwsAccountSummary,
  AwsActionResult,
  AwsActionRequest,
  AwsConnectionReport,
  AwsConnectRequest,
  AwsInventoryReport,
  AwsResourceDetail,
  AwsService,
  AwsVerification,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { auditActor } from '../../platform/identity/principal';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { AwsAccountDocument } from './account';
import { AwsConnectionService } from './connection-service';
import { AwsConnectionStore } from './connection-store';
import { AwsApiError, AwsConnectionError } from './errors';
import { AwsActions } from './products/actions';
import { AwsDetailService } from './products/detail';
import { AwsInventoryService } from './products/inventory';

const SERVICES: readonly AwsService[] = ['compute', 'storage', 'database'];

/**
 * `/settings/aws-connection`: the AWS Account surface of the signed-in
 * operator's Workspace.
 *
 * The key pair is written and summarized per Account; no answer echoes it.
 * Verify is a bounded Cloud Control read that proves the pair and the region.
 */
@Controller('settings/aws-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class AwsConnectionController {
  constructor(
    private readonly connection: AwsConnectionService,
    private readonly store: AwsConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<AwsConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<AwsAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** A bounded read proving the key pair and region, with the failure classified. */
  @Get('verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Query('account') account?: string): Promise<AwsVerification> {
    const document = await this.require(account);
    try {
      return await this.connection.verify(document);
    } catch (error) {
      throw awsConnectionError(error);
    }
  }

  /** Connect one Account: the access key pair plus the region to sign for. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<AwsAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as AwsConnectRequest;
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
      throw awsConnectionError(error);
    }
  }

  /** Change the region an Account's reads are signed for. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<AwsAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw awsConnectionError(error);
    }
  }

  private async require(account: string | undefined) {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose an AWS account.');
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown AWS account.');
    return document;
  }

  private write(document: AwsAccountDocument) {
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
 * `/aws/products`: the AWS inventory, one resource's detail and the
 * provider-owned actions for one Workspace.
 *
 * Every baseline write handler is configuration-only, so the actions endpoint
 * answers them as unsupported rather than pretending a contract exists.
 */
@Controller('aws/products')
@UseGuards(TenantGuard, OperatorGuard)
export class AwsProductsController {
  constructor(
    private readonly store: AwsConnectionStore,
    private readonly inventoryService: AwsInventoryService,
    private readonly detailService: AwsDetailService,
    private readonly actionsService: AwsActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<AwsInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document, readService(service));
    } catch (error) {
      throw awsConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<AwsResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id, readService(service));
    } catch (error) {
      throw awsConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<AwsActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter an AWS action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actionsService.act(document, input as unknown as AwsActionRequest);
    } catch (error) {
      throw awsConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<AwsAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose an AWS account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown AWS account.');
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

function readService(value: string | undefined): AwsService | undefined {
  if (value === undefined || value === '') return undefined;
  if (!SERVICES.includes(value as AwsService))
    throw new BadRequestException('Unknown AWS service.');
  return value as AwsService;
}

/** Map a connection failure to its HTTP answer without leaking credentials. */
export function awsConnectionError(error: unknown): Error {
  if (error instanceof AwsConnectionError) return new BadRequestException(error.message);
  if (error instanceof AwsApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`AWS rejected the credentials: ${error.message}`);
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
