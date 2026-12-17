import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type {
  AccountSummary,
  Capability,
  OracleAccountUpdate,
  OracleCloudAccountSummary,
  OracleCloudConnectRequest,
  OracleCloudConnectionReport,
  OracleScope,
  OracleScopeDiscovery,
  OracleServiceConnectionRequest,
  OracleTopic,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../../platform/identity/guards';
import { auditActor } from '../../../platform/identity/principal';
import {
  RequestContext,
  type RequestContextValue,
} from '../../../platform/identity/request-context';
import { isRecord } from '../../../record';
import { resolveOracleServiceScope } from './account';
import { OracleCloudConnectionService, readOracleSigningKey } from './connection-service';
import { OracleCloudConnectionStore } from './connection-store';
import { discoverOracleScope, discoverOracleTopics } from './discovery';
import { OracleCloudApiError, OracleCloudConnectionError } from './errors';
import { isOracleRegion, readOracleCompartmentScope } from './scope';

/**
 * `/settings/oracle-cloud-connection`: the Oracle Cloud Account surface of the
 * signed-in operator's Workspace.
 *
 * The first endpoints keep the shapes the ported Oracle Cloud form calls
 * (defaults, connect, discover, topics); the `accounts` endpoints expose the
 * provider-first model where one Account has a signing principal, a resource
 * tenancy and per-Service overrides (ADR 0018). No answer echoes a private key.
 */
@Controller('settings/oracle-cloud-connection')
@UseGuards(TenantGuard, OperatorGuard)
export class OracleCloudConnectionController {
  constructor(
    private readonly connection: OracleCloudConnectionService,
    private readonly store: OracleCloudConnectionStore,
    private readonly context: RequestContext,
  ) {}

  /** The ported form's default values for one Account. */
  @Get()
  @Header('Cache-Control', 'private, no-store')
  async defaults(@Query('account') account: unknown): Promise<{ defaults: OracleScope | null }> {
    if (typeof account !== 'string' || account === '')
      throw new BadRequestException('Choose an Oracle Cloud account.');
    const document = await this.read(account);
    if (document === undefined) return { defaults: null };
    return {
      defaults: {
        tenancy: document.resourceTenancy,
        region: document.signing.region,
        compartment: document.compartment,
      },
    };
  }

  /** Every Account and its Service scopes. */
  @Get('accounts')
  @Header('Cache-Control', 'private, no-store')
  async report(): Promise<OracleCloudConnectionReport> {
    const documents = await this.documents();
    return this.connection.report(documents);
  }

  /** One Account's summary. */
  @Get('accounts/:account')
  @Header('Cache-Control', 'private, no-store')
  async account(@Param('account') account: string): Promise<OracleCloudAccountSummary> {
    const document = await this.read(account);
    if (document === undefined) throw new BadRequestException('Unknown Oracle Cloud account.');
    return this.connection.status(document);
  }

  /** The ported form's update: region, compartment and optionally key fields. */
  @Put()
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  async update(@Body() input: unknown): Promise<void> {
    if (
      !isRecord(input) ||
      typeof input.account !== 'string' ||
      typeof input.oracleRegion !== 'string' ||
      typeof input.oracleCompartmentId !== 'string'
    )
      throw new BadRequestException('Enter an account, region and default compartment.');
    const document = await this.require(input.account);
    const update = input as OracleAccountUpdate;
    try {
      const result = this.connection.updateDefaults(document, {
        oracleRegion: update.oracleRegion,
        oracleCompartmentId: update.oracleCompartmentId,
        ...(update.signingKey === undefined
          ? {}
          : {
              signingKey: {
                oracleUserOcid: update.signingKey.oracleUserOcid,
                oracleFingerprint: update.signingKey.oracleFingerprint,
                oraclePrivateKey: update.signingKey.oraclePrivateKey,
              },
            }),
      });
      await this.write(result.document);
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** Discover regions and compartments for a signing key before connecting. */
  @Post('discover')
  @Header('Cache-Control', 'private, no-store')
  async discover(@Body() input: unknown): Promise<OracleScopeDiscovery> {
    if (!isRecord(input))
      throw new BadRequestException(
        'Enter a commercial OCI tenancy, user, fingerprint, private key and region.',
      );
    try {
      return await discoverOracleScope(readOracleSigningKey(input));
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** The ONS topics of one Account's compartment, for the ported publish form. */
  @Post('topics')
  @Header('Cache-Control', 'private, no-store')
  async topics(@Body() input: unknown): Promise<OracleTopic[]> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Choose an Oracle Cloud account.');
    const document = await this.require(input.account);
    const signing = resolveOracleServiceScope(document, 'notifications');
    const region =
      typeof input.oracleRegion === 'string' && input.oracleRegion !== ''
        ? input.oracleRegion
        : signing.region;
    if (!isOracleRegion(region)) throw new BadRequestException('Enter a commercial OCI region.');
    const compartment = readOracleCompartmentScope(
      typeof input.oracleCompartmentId === 'string' && input.oracleCompartmentId !== ''
        ? input.oracleCompartmentId
        : signing.compartment,
      signing.resourceTenancy,
    ).compartment;
    const discovery = await discoverOracleTopics({ ...signing.signing, region }, compartment);
    if (discovery.topics.length === 0 && discovery.warnings.length > 0)
      throw new BadRequestException(discovery.warnings.join(' '));
    return discovery.topics.map(({ id, name }) => ({ id, name }));
  }

  /** Connect one Account with its signing key and default scope. */
  @Post()
  @Header('Cache-Control', 'private, no-store')
  async connect(@Body() input: unknown): Promise<AccountSummary> {
    if (!isRecord(input) || typeof input.account !== 'string')
      throw new BadRequestException('Enter a valid account label.');
    const request = input as unknown as OracleCloudConnectRequest;
    const existing = await this.store.read(
      this.tenant().workspace.id,
      request.account,
      this.actor(),
    );
    try {
      const result = this.connection.connect(existing, request);
      await this.write(result.document);
      return { provider: 'oracle-cloud', account: request.account, note: null, email: null };
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** Override one Service connection's principal, region or scope. */
  @Put('accounts/:account/services/:capability')
  @Header('Cache-Control', 'private, no-store')
  async setService(
    @Param('account') account: string,
    @Param('capability') capability: Capability,
    @Body() input: unknown,
  ) {
    const document = await this.require(account);
    if (!isRecord(input)) throw new BadRequestException('Enter a service scope to override.');
    try {
      const result = this.connection.setService(document, {
        ...(input as OracleServiceConnectionRequest),
        account,
        capability,
      });
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** Remove one Service override; the Account defaults apply again. */
  @Delete('accounts/:account/services/:capability')
  @Header('Cache-Control', 'private, no-store')
  async clearService(
    @Param('account') account: string,
    @Param('capability') capability: Capability,
  ) {
    const document = await this.require(account);
    try {
      const result = this.connection.clearService(document, capability);
      await this.write(result.document);
      return result.status;
    } catch (error) {
      throw connectionError(error);
    }
  }

  private async documents() {
    const workspace = this.tenant().workspace.id;
    const accounts = await this.store.accounts(workspace);
    const documents = [];
    for (const account of accounts) {
      const document = await this.store.read(workspace, account, this.actor());
      if (document !== undefined) documents.push(document);
    }
    return documents;
  }

  private read(account: string) {
    return this.store.read(this.tenant().workspace.id, account, this.actor());
  }

  private async require(account: string) {
    const document = await this.read(account);
    if (document === undefined) throw new BadRequestException('Unknown Oracle Cloud account.');
    return document;
  }

  private write(document: Parameters<OracleCloudConnectionStore['write']>[1]) {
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

/** Map a connection failure to its HTTP answer without leaking key material. */
export function connectionError(error: unknown): Error {
  if (error instanceof OracleCloudConnectionError) return new BadRequestException(error.message);
  if (error instanceof OracleCloudApiError) {
    switch (error.kind) {
      case 'unauthorized':
        return new UnauthorizedException(error.message);
      case 'forbidden':
        return new ForbiddenException(error.message);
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
