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
  GithubAccountSummary,
  GithubActionResult,
  GithubActionRequest,
  GithubConnectionReport,
  GithubConnectRequest,
  GithubInventoryReport,
  GithubResourceDetail,
  GithubService,
  GithubVerification,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { auditActor } from '../../platform/identity/principal';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { GithubAccountDocument } from './account';
import { GithubConnectionService } from './connection-service';
import { GithubConnectionStore } from './connection-store';
import { GithubApiError, GithubConnectionError } from './errors';
import { GithubActions } from './products/actions';
import { GithubDetailService } from './products/detail';
import { GithubInventoryService } from './products/inventory';

const SERVICES: readonly GithubService[] = ['actions'];

/**
 * `/settings/github-connection`: the GitHub Account surface of the signed-in
 * operator's Workspace.
 *
 * The token is written and summarized per Account; no answer echoes it.
 * Verify is a bounded repository and workflow read that proves the token and
 * its Actions access.
 */
@Controller('settings/github-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class GithubConnectionController {
  constructor(
    private readonly connection: GithubConnectionService,
    private readonly store: GithubConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<GithubConnectionReport> {
    const documents = [];
    for (const account of await this.store.accounts(this.tenant().workspace.id)) {
      const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return this.connection.report(documents);
  }

  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<GithubAccountSummary> {
    const document = await this.require(account);
    return this.connection.status(document);
  }

  /** A bounded read proving the token and Actions access, with failures classified. */
  @Get('verify')
  @Header('Cache-Control', 'private, no-store')
  async verify(@Query('account') account?: string): Promise<GithubVerification> {
    const document = await this.require(account);
    try {
      return await this.connection.verify(document);
    } catch (error) {
      throw githubConnectionError(error);
    }
  }

  /** Connect one Account: the token plus the optional organization/repository scope. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<GithubAccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as GithubConnectRequest;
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
      throw githubConnectionError(error);
    }
  }

  /** Narrow an Account's reads to one organization or repository. */
  @Put('accounts/:account/scope')
  @Header('Cache-Control', 'private, no-store')
  async setScope(
    @Param('account') account: string,
    @Body() input: unknown,
  ): Promise<GithubAccountSummary> {
    const document = await this.require(account);
    try {
      const result = this.connection.setScope(document, input as never);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw githubConnectionError(error);
    }
  }

  private async require(account: string | undefined) {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a GitHub account.');
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown GitHub account.');
    return document;
  }

  private write(document: GithubAccountDocument) {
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
 * `/github/products`: the GitHub inventory, one workflow's detail and the
 * provider-owned actions for one Workspace.
 *
 * The baseline serves workflow inventory only, so the actions endpoint answers
 * the configuration-only operations as unsupported rather than pretending a
 * contract exists.
 */
@Controller('github/products')
@UseGuards(TenantGuard, OperatorGuard)
export class GithubProductsController {
  constructor(
    private readonly store: GithubConnectionStore,
    private readonly inventoryService: GithubInventoryService,
    private readonly detailService: GithubDetailService,
    private readonly actionsService: GithubActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<GithubInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document, readService(service));
    } catch (error) {
      throw githubConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
    @Query('service') service?: string,
  ): Promise<GithubResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id, readService(service));
    } catch (error) {
      throw githubConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<GithubActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter a GitHub action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actionsService.act(document, input as unknown as GithubActionRequest);
    } catch (error) {
      throw githubConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<GithubAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a GitHub account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown GitHub account.');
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

function readService(value: string | undefined): GithubService | undefined {
  if (value === undefined || value === '') return undefined;
  if (!SERVICES.includes(value as GithubService))
    throw new BadRequestException('Unknown GitHub service.');
  return value as GithubService;
}

/** Map a connection failure to its HTTP answer without leaking credentials. */
export function githubConnectionError(error: unknown): Error {
  if (error instanceof GithubConnectionError) return new BadRequestException(error.message);
  if (error instanceof GithubApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new BadRequestException(`GitHub rejected the credentials: ${error.message}`);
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
