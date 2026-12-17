import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Post,
  Put,
  Query,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  CAPABILITIES,
  PROVIDER_NAMES,
  type AccountSummary,
  type AdapterSurface,
  type AnalyticsReport,
  type Capability,
  type ControlChange,
  type ControlSettings,
  type CredentialField,
  type CredentialVerificationHistory,
  type DecisionPage,
  type PinState,
  type ProviderName,
  type QuotaObservation,
  type QuotaReport,
  type RoutingDecision,
  type RoutingReadiness,
  type SystemDiagnostics,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../platform/identity/guards';
import { auditActor, type OperatorPrincipal } from '../platform/identity/principal';
import { RequestContext } from '../platform/identity/request-context';
import { ControlReadModel } from './control-read-model';
import { analyticsExport, exportDocument, exportFilename, type ExportFormat } from './export';
import { AnalyticsReadModel } from './read-model';
import { DEFAULT_ACCOUNT, isAccountLabel, type ScopeIdentity } from './scope';

const MAX_RANGE_MS = 30 * 86_400_000;

/** The dashboard read model: overview, quotas, analytics, trace, health, settings. */
@Controller()
@UseGuards(TenantGuard)
export class AnalyticsController {
  constructor(
    private readonly read: AnalyticsReadModel,
    private readonly control: ControlReadModel,
    private readonly context: RequestContext,
  ) {}

  private workspaceId(): string {
    const current = this.context.current();
    if (current?.kind !== 'tenant') throw new UnauthorizedException('Unknown Workspace');
    return current.workspace.id;
  }

  private operator(): OperatorPrincipal {
    const current = this.context.current();
    if (current?.kind !== 'tenant' || current.principal?.kind !== 'operator_user')
      throw new UnauthorizedException('Sign in to this Workspace');
    return current.principal;
  }

  // --------------------------------------------------------------- directory

  @Get('adapter-surfaces')
  @Header('Cache-Control', 'private, no-store')
  surfaces(): Promise<AdapterSurface[]> {
    return this.read.surfaces(this.workspaceId());
  }

  // ------------------------------------------------------------------ quotas

  @Get('quotas')
  @Header('Cache-Control', 'private, no-store')
  quotas(@Query('capability') capability?: string): Promise<QuotaReport[]> {
    return this.read.reports(this.workspaceId(), capabilityParam(capability));
  }

  @Get('analytics')
  @Header('Cache-Control', 'private, no-store')
  analytics(
    @Query('provider') provider?: string,
    @Query('capability') capability?: string,
    @Query('account') account?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<AnalyticsReport> {
    const range = analyticsRange(from, to);
    return this.read.analytics(this.workspaceId(), {
      provider: providerParam(provider),
      capability: capabilityParam(capability),
      account: accountParam(account),
      ...range,
    });
  }

  /** The same report as a redacted CSV or JSON file for sharing. */
  @Get('analytics/export')
  @Header('Cache-Control', 'private, no-store')
  async export(
    @Res() response: Response,
    @Query('format') format?: string,
    @Query('provider') provider?: string,
    @Query('capability') capability?: string,
    @Query('account') account?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ): Promise<void> {
    const shape: ExportFormat =
      format === undefined || format === 'csv'
        ? 'csv'
        : format === 'json'
          ? 'json'
          : invalid('format must be csv or json');
    const range = analyticsRange(from, to);
    const report = await this.read.analytics(this.workspaceId(), {
      provider: providerParam(provider),
      capability: capabilityParam(capability),
      account: accountParam(account),
      ...range,
    });
    const drift = await this.read.drift(this.workspaceId(), range.from, range.to);
    const body = analyticsExport(exportDocument(report, drift), shape);
    response.setHeader(
      'content-type',
      shape === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
    );
    response.setHeader(
      'content-disposition',
      `attachment; filename="${exportFilename(report, shape)}"`,
    );
    response.send(body);
  }

  @Get('quota-observations')
  @Header('Cache-Control', 'private, no-store')
  async observations(
    @Query('provider') provider?: string,
    @Query('capability') capability?: string,
    @Query('account') account?: string,
  ): Promise<{ report: QuotaReport; resetsAt: string | null; history: QuotaObservation[] }> {
    const name = providerParam(provider);
    const capabilityName = capabilityParam(capability);
    if (name === undefined || capabilityName === undefined)
      throw new BadRequestException('Choose a provider, account and capability');
    const identity: ScopeIdentity = {
      provider: name,
      capability: capabilityName,
      account: accountParam(account) ?? DEFAULT_ACCOUNT,
    };
    const to = new Date();
    const from = new Date(to.getTime() - MAX_RANGE_MS);
    return this.read.observations(
      this.workspaceId(),
      identity,
      from.toISOString(),
      to.toISOString(),
    );
  }

  // ------------------------------------------------------------ routing trace

  @Get('decisions')
  @Header('Cache-Control', 'private, no-store')
  decisions(@Query('limit') limit?: string): Promise<RoutingDecision[]> {
    return this.control.decisions(this.workspaceId(), { limit: limitParam(limit) });
  }

  @Get('decisions/page')
  @Header('Cache-Control', 'private, no-store')
  decisionPage(
    @Query('limit') limit?: string,
    @Query('before') before?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('provider') provider?: string,
    @Query('account') account?: string,
    @Query('capability') capability?: string,
    @Query('outcome') outcome?: string,
  ): Promise<DecisionPage> {
    if (outcome !== undefined && outcome !== 'sent' && outcome !== 'failed')
      throw new BadRequestException('outcome must be sent or failed');
    return this.control.decisionPage(this.workspaceId(), {
      limit: limitParam(limit),
      ...(before === undefined ? {} : { before: numberParam(before, 'before') }),
      ...(from === undefined ? {} : { from: dateParam(from, 'from') }),
      ...(to === undefined ? {} : { to: dateParam(to, 'to') }),
      ...(provider === undefined ? {} : { provider: providerParam(provider) }),
      ...(account === undefined ? {} : { account: accountParam(account) }),
      ...(capability === undefined ? {} : { capability: capabilityParam(capability) }),
      ...(outcome === undefined ? {} : { outcome }),
    });
  }

  @Get('decisions/trace')
  @Header('Cache-Control', 'private, no-store')
  trace(@Query('id') id?: string): Promise<RoutingDecision[]> {
    if (id === undefined || id === '')
      throw new BadRequestException('Choose a decision or request id');
    return this.control.trace(this.workspaceId(), id);
  }

  @Get('pin')
  @Header('Cache-Control', 'private, no-store')
  async pin(): Promise<PinState> {
    return { provider: await this.read.pin(this.workspaceId()) };
  }

  @Post('pin')
  @UseGuards(OperatorGuard)
  async setPin(@Body() body: { provider?: string | null }): Promise<PinState> {
    const provider = pinParam(body?.provider);
    await this.read.setPin(this.workspaceId(), provider);
    return { provider };
  }

  @Delete('pin')
  @UseGuards(OperatorGuard)
  async clearPin(): Promise<PinState> {
    await this.read.setPin(this.workspaceId(), null);
    return { provider: null };
  }

  @Get('routing-readiness')
  @Header('Cache-Control', 'private, no-store')
  readiness(): Promise<RoutingReadiness[]> {
    return this.control.readiness(this.workspaceId());
  }

  // ------------------------------------------------------------------ health

  @Get('diagnostics')
  @Header('Cache-Control', 'private, no-store')
  diagnostics(): Promise<SystemDiagnostics> {
    return this.control.diagnostics(this.workspaceId());
  }

  // ---------------------------------------------------------------- settings

  @Get('settings')
  @Header('Cache-Control', 'private, no-store')
  settings(): Promise<ControlSettings> {
    return this.control.settings(this.workspaceId());
  }

  @Put('settings/credentials')
  @UseGuards(OperatorGuard)
  async updateCredential(@Body() body: unknown): Promise<CredentialField> {
    if (!isRecord(body)) throw new BadRequestException('Send one Credential field');
    const provider = providerParam(stringField(body.provider));
    const capability = capabilityParam(stringField(body.capability));
    const field = stringField(body.field);
    const value = body.value;
    if (provider === undefined || capability === undefined || field === undefined)
      throw new BadRequestException('Choose a provider, capability and field');
    if (typeof value !== 'string')
      throw new BadRequestException('value must be a string; an empty value removes the field');
    return this.control.updateCredential(
      this.workspaceId(),
      {
        provider,
        capability,
        field,
        value,
        ...(stringField(body.account) ? { account: stringField(body.account)! } : {}),
      },
      auditActor(this.operator()),
    );
  }

  @Post('settings/accounts')
  @UseGuards(OperatorGuard)
  async createAccount(@Body() body: unknown): Promise<AccountSummary> {
    if (!isRecord(body)) throw new BadRequestException('Send one Account');
    const provider = providerParam(stringField(body.provider));
    const account = stringField(body.account);
    if (provider === undefined || account === undefined || !isAccountLabel(account))
      throw new BadRequestException('Choose a Provider and a valid Account label');
    return this.control.createAccount(this.workspaceId(), {
      provider,
      account,
      ...(stringField(body.note) ? { note: stringField(body.note)! } : {}),
      ...(stringField(body.email) ? { email: stringField(body.email)! } : {}),
    });
  }

  @Put('settings/accounts')
  @UseGuards(OperatorGuard)
  async updateAccount(@Body() body: unknown): Promise<AccountSummary> {
    if (!isRecord(body)) throw new BadRequestException('Send one Account change');
    const provider = providerParam(stringField(body.provider));
    const account = stringField(body.account);
    if (provider === undefined || account === undefined || !isAccountLabel(account))
      throw new BadRequestException('Choose a Provider and a valid Account label');
    const renameTo = stringField(body.renameTo);
    if (renameTo !== undefined && !isAccountLabel(renameTo))
      throw new BadRequestException('The new Account label is not valid');
    return this.control.updateAccount(
      this.workspaceId(),
      {
        provider,
        account,
        ...(renameTo === undefined ? {} : { renameTo }),
        ...(body.note === undefined ? {} : { note: body.note === null ? null : String(body.note) }),
        ...(body.email === undefined
          ? {}
          : { email: body.email === null ? null : String(body.email) }),
      },
      auditActor(this.operator()),
    );
  }

  @Delete('settings/accounts')
  @UseGuards(OperatorGuard)
  async deleteAccount(
    @Query('provider') provider?: string,
    @Query('account') account?: string,
  ): Promise<{ deleted: boolean }> {
    const name = providerParam(provider);
    if (name === undefined || account === undefined || !isAccountLabel(account))
      throw new BadRequestException('Choose a Provider and a valid Account label');
    return {
      deleted: await this.control.deleteAccount(
        this.workspaceId(),
        name,
        account,
        auditActor(this.operator()),
      ),
    };
  }

  @Get('credential-verifications')
  @Header('Cache-Control', 'private, no-store')
  verifications(): Promise<CredentialVerificationHistory[]> {
    return this.control.credentialVerifications(this.workspaceId());
  }

  @Get('control-changes')
  @Header('Cache-Control', 'private, no-store')
  changes(): Promise<ControlChange[]> {
    return this.control.changes(this.workspaceId());
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function invalid(message: string): never {
  throw new BadRequestException(message);
}

function providerParam(value: string | undefined): ProviderName | undefined {
  if (value === undefined || value === '') return undefined;
  if (!(PROVIDER_NAMES as readonly string[]).includes(value))
    throw new BadRequestException('Choose a known Provider');
  return value as ProviderName;
}

function capabilityParam(value: string | undefined): Capability | undefined {
  if (value === undefined || value === '') return undefined;
  if (!(CAPABILITIES as readonly string[]).includes(value))
    throw new BadRequestException('Choose a known Capability');
  return value as Capability;
}

function accountParam(value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!isAccountLabel(value)) throw new BadRequestException('Choose a valid Account label');
  return value;
}

function pinParam(value: string | null | undefined): ProviderName | null {
  if (value === null || value === undefined || value === '') return null;
  if (!(PROVIDER_NAMES as readonly string[]).includes(value))
    throw new BadRequestException('Pin one known Provider or clear the pin');
  return value as ProviderName;
}

function limitParam(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new BadRequestException('limit must be an integer');
  return Math.min(Math.max(parsed, 1), 500);
}

function numberParam(value: string, name: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new BadRequestException(`${name} must be an integer`);
  return parsed;
}

function dateParam(value: string, name: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new BadRequestException(`${name} must be a date`);
  return new Date(parsed).toISOString();
}

function analyticsRange(from?: string, to?: string): { from: string; to: string } {
  const end = to === undefined ? Date.now() : Date.parse(to);
  const start = from === undefined ? end - 7 * 86_400_000 : Date.parse(from);
  if (!Number.isFinite(end) || !Number.isFinite(start) || start > end || end - start > MAX_RANGE_MS)
    throw new BadRequestException('Choose an analytics window of up to 30 days');
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString() };
}
