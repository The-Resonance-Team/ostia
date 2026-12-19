import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import type {
  AdapterSurface,
  ActRequest,
  InventoryQuery,
  NotifyRequest,
  PinState,
  ProvisionRequest,
} from '@ostia/contracts';
import type { Request } from 'express';
import { getHostedState } from '../hosted-state';
import { ResourceRuns } from '../flows/resource-runs';
import { controlActor } from '../operations/actor';
import { Observations } from '../operations/observations';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { CredentialChecks } from '../credentials/credential-checks';
import { VerifyCredentialDto } from '../credentials/verify-credential.dto';
import { readDecisionQuery, readRoutingScope, readTraceId } from './operator-query';
import { DEFAULT_ACCOUNT, isAccountName } from '../credentials/credentials';
import { RedactionService } from '../credentials/redaction.service';
import { CAPABILITIES, isCapability } from '../providers/capability';
import { CapabilityAdapterRegistry } from '../providers/capability-adapter-registry';
import { isActiveProviderName, activeProviderNames } from '../providers/provider';
import { EnforceFreeAllowance, FreeAllowanceGuard } from '../quotas/free-allowance.guard';
import type { RoutingDecision } from './routing-decision';
import { Router, type ActRouteResult, type ProvisionRouteResult, type RouteResult } from './router';
import type { HostedDecisions, HostedRoutingPin } from '../hosted-state';
import { DecisionLog } from './decision-log';
import { RoutingPin } from './routing-pin';

/** The longest `message` /notify and /act accept. */
export const MAX_MESSAGE_LENGTH = 4096;

/** The largest page /decisions returns. */
export const MAX_DECISIONS_LIMIT = 500;

// The request shapes are part of the shared HTTP contract.
export type { ActRequest, InventoryQuery, NotifyRequest, PinState, ProvisionRequest };

@Controller()
export class RoutingController {
  constructor(
    private readonly router: Router,
    @Inject(DecisionLog) private readonly decisions: DecisionLog | HostedDecisions,
    @Inject(RoutingPin) private readonly pin: RoutingPin | HostedRoutingPin,
    private readonly capabilities: CapabilityAdapterRegistry,
    private readonly redaction: RedactionService,
    private readonly credentials: CredentialAdapters,
    private readonly observations: Observations,
    private readonly credentialChecks: CredentialChecks,
    private readonly runs: ResourceRuns,
  ) {}

  /**
   * Sends a notification through the routed Provider and answers the
   * decision. A routed request that cannot be sent is a 502 with the failed
   * decision as the body, so the caller sees why.
   */
  @Post('notify')
  @HttpCode(200)
  @UseGuards(FreeAllowanceGuard)
  @EnforceFreeAllowance('notifications')
  async notify(@Body() body: NotifyRequest): Promise<RouteResult> {
    if (typeof body?.message !== 'string' || body.message.trim() === '') {
      throw new BadRequestException('message must be a non-empty string');
    }
    if (body.message.length > MAX_MESSAGE_LENGTH) {
      throw new BadRequestException(`message must be at most ${MAX_MESSAGE_LENGTH} characters`);
    }
    if (body.provider !== undefined && !isActiveProviderName(body.provider)) {
      throw new BadRequestException(`provider must be one of ${activeProviderNames.join(', ')}`);
    }
    const account = parseAccount(body.account);
    const oracleTopicId = body.oracleTopicId;
    if (
      oracleTopicId !== undefined &&
      (body.provider !== 'oracle-cloud' ||
        account === undefined ||
        typeof oracleTopicId !== 'string' ||
        !/^ocid1\.onstopic\.[a-z0-9.-]{1,512}$/u.test(oracleTopicId))
    )
      throw new BadRequestException('Choose an Oracle Cloud account and its Notifications topic.');
    return this.router.notify(
      oracleTopicId === undefined
        ? { message: body.message }
        : { message: body.message, oracleTopicId },
      body.provider,
      account,
    );
  }

  /**
   * Reads one Provider's Inventory for one Capability: its resources and
   * remaining headroom. An unknown Provider or Capability, or a pair with no
   * adapter, is a 400; a Provider API error surfaces as a 502.
   */
  @Get('adapter-surfaces')
  surfaces(): Promise<AdapterSurface[]> {
    // A disabled Provider keeps its adapters and stored Credentials, but it is
    // not served: leave it out of the surface directory.
    const adapters = this.capabilities
      .list()
      .filter(({ provider }) => isActiveProviderName(provider));
    return Promise.all(
      adapters.flatMap((adapter) =>
        this.credentials.accounts(adapter.provider).map(async (account) => {
          const configured =
            adapter.isConfigured?.(account) ??
            this.credentials.isConfigured(adapter.provider, adapter.capability, account);
          return {
            provider: adapter.provider,
            capability: adapter.capability,
            account,
            configured,
            inventory: adapter.inventorySource ?? 'remote',
            act: !!adapter.act,
            ...(adapter.provider === 'cloudflare' &&
              adapter.capability === 'storage' && {
                r2BucketWithKey: await this.runs.r2ProvisionReady(account),
              }),
            provisionKinds:
              configured && adapter.provisionConfigured?.(account) === false
                ? []
                : (adapter.provisionKinds ?? []),
          };
        }),
      ),
    );
  }

  @Get('routing-readiness')
  readiness() {
    return this.router.readiness();
  }

  @Get('routing-preview')
  preview(@Query() query: Record<string, string | undefined>) {
    return this.router.preview(readRoutingScope(query));
  }

  @Get('credential-verifications')
  @Header('Cache-Control', 'private, no-store')
  verificationHistory() {
    return this.credentialChecks.list();
  }

  @Post('credentials-check')
  @HttpCode(200)
  async recordVerification(
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    body: VerifyCredentialDto,
  ) {
    const scope = this.credentialScope(body);
    return this.credentialChecks.manual(scope);
  }

  @Post('credential-verifications')
  @HttpCode(200)
  verifyProvider(@Body() body?: { provider?: unknown; account?: unknown }) {
    if (!isActiveProviderName(body?.provider))
      throw new BadRequestException('Choose a known provider');
    if (
      body.account !== undefined &&
      (!isAccountName(body.account) ||
        !this.credentials.accounts(body.provider).includes(body.account))
    )
      throw new BadRequestException('Unknown account for this provider');
    return this.credentialChecks.verifyProvider(body.provider, body.account);
  }

  private credentialScope(query: InventoryQuery) {
    const { provider, capability } = query ?? {};
    if (
      !isActiveProviderName(provider) ||
      typeof capability !== 'string' ||
      !isCapability(capability)
    )
      throw new BadRequestException('Choose a known provider and capability');
    const account = parseAccount(query.account) ?? DEFAULT_ACCOUNT;
    if (!this.credentials.accounts(provider).includes(account))
      throw new BadRequestException('Unknown account for this provider');
    return { provider, capability, account };
  }

  @Get('credentials-check')
  verify(@Query() query: InventoryQuery) {
    return this.credentialChecks.manual(this.credentialScope(query), true);
  }

  @Get('inventory')
  async inventory(@Query() query: InventoryQuery & { regions?: string }) {
    if (!isActiveProviderName(query?.provider)) {
      throw new BadRequestException(`provider must be one of ${activeProviderNames.join(', ')}`);
    }
    if (typeof query?.capability !== 'string' || !isCapability(query.capability)) {
      throw new BadRequestException(`capability must be one of ${CAPABILITIES.join(', ')}`);
    }
    const adapter = this.capabilities.find(query.provider, query.capability);
    if (!adapter) {
      throw new BadRequestException(`"${query.provider}" has no adapter for "${query.capability}"`);
    }
    const account = parseAccount(query.account);
    const label = account ?? DEFAULT_ACCOUNT;
    const snapshot =
      adapter.inventorySource !== 'configuration' &&
      this.credentials.accounts(query.provider).includes(label)
        ? this.credentialChecks.tryCapture({
            provider: query.provider,
            capability: query.capability,
            account: label,
          })
        : undefined;
    try {
      const report = await this.capabilities.inventory(query.provider, query.capability, account, {
        includeRegions: query.regions === 'all',
        credentialVersion: snapshot?.fingerprint ?? undefined,
        ...(snapshot && {
          onRead: (result) =>
            this.credentialChecks.observeRead(snapshot, result).catch(() => undefined),
        }),
      });
      if (!report) throw new Error(`"${query.provider}" has no adapter for "${query.capability}"`);
      return report;
    } catch (error) {
      if (snapshot)
        await this.credentialChecks
          .observeRejection(snapshot, error, 'this service read')
          .catch(() => undefined);
      const message = this.redaction.redact(error instanceof Error ? error.message : String(error));
      // A missing Credential is a configuration state, not a server fault.
      if (/is not configured/u.test(message)) throw new ServiceUnavailableException(message);
      throw new BadGatewayException(message);
    }
  }

  /**
   * Runs one Act depth for a Capability through the routing order and answers
   * the decision.
   *
   * An unknown Capability, an unknown Provider, a Provider with no adapter or
   * no Act depth for the Capability, or a body that is not an object is a
   * 400; a routed request that cannot run answers 200 with the failed
   * decision, like /notify.
   */
  @Post('act')
  @HttpCode(200)
  @UseGuards(FreeAllowanceGuard)
  @EnforceFreeAllowance()
  async act(@Body() body: ActRequest): Promise<ActRouteResult> {
    if (typeof body?.capability !== 'string' || !isCapability(body.capability)) {
      throw new BadRequestException(`capability must be one of ${CAPABILITIES.join(', ')}`);
    }
    if (body.provider !== undefined && !isActiveProviderName(body.provider)) {
      throw new BadRequestException(`provider must be one of ${activeProviderNames.join(', ')}`);
    }
    if (
      body.input !== undefined &&
      (typeof body.input !== 'object' || body.input === null || Array.isArray(body.input))
    ) {
      throw new BadRequestException('input must be an object');
    }
    const message = body.input?.message;
    if (typeof message === 'string' && message.length > MAX_MESSAGE_LENGTH) {
      throw new BadRequestException(
        `input.message must be at most ${MAX_MESSAGE_LENGTH} characters`,
      );
    }
    const capability = body.capability;
    if (body.provider !== undefined) {
      const adapter = this.capabilities.find(body.provider, capability);
      if (!adapter) {
        throw new BadRequestException(`"${body.provider}" has no adapter for "${capability}"`);
      }
      if (!adapter.act) {
        throw new BadRequestException(`"${body.provider}" has no act depth for "${capability}"`);
      }
    }
    return this.router.act(capability, body.input ?? {}, body.provider, parseAccount(body.account));
  }

  /**
   * Creates or destroys one resource through a Provider's Provision depth and
   * answers the decision.
   *
   * An unknown Capability, an unknown Provider, a Provider with no adapter or
   * no Provision depth, a missing kind or name, or an unknown action is a
   * 400; a routed request that cannot run answers 200 with the failed
   * decision, like /act.
   */
  @Post('provision')
  @HttpCode(200)
  @UseGuards(FreeAllowanceGuard)
  @EnforceFreeAllowance()
  async provision(@Body() body: ProvisionRequest): Promise<ProvisionRouteResult> {
    if (typeof body?.capability !== 'string' || !isCapability(body.capability)) {
      throw new BadRequestException(`capability must be one of ${CAPABILITIES.join(', ')}`);
    }
    if (body.provider !== undefined && !isActiveProviderName(body.provider)) {
      throw new BadRequestException(`provider must be one of ${activeProviderNames.join(', ')}`);
    }
    if (body.action !== 'create' && body.action !== 'destroy') {
      throw new BadRequestException('action must be one of create, destroy');
    }
    for (const field of ['kind', 'name'] as const) {
      if (typeof body[field] !== 'string' || body[field].trim() === '') {
        throw new BadRequestException(`${field} must be a non-empty string`);
      }
    }
    if (
      body.options !== undefined &&
      (typeof body.options !== 'object' || body.options === null || Array.isArray(body.options))
    ) {
      throw new BadRequestException('options must be an object');
    }
    const capability = body.capability;
    if (body.provider !== undefined) {
      const adapter = this.capabilities.find(body.provider, capability);
      if (!adapter) {
        throw new BadRequestException(`"${body.provider}" has no adapter for "${capability}"`);
      }
      if (!adapter.provision) {
        throw new BadRequestException(
          `"${body.provider}" has no provision depth for "${capability}"`,
        );
      }
    }
    return this.router.provision(
      capability,
      {
        action: body.action,
        kind: body.kind,
        name: body.name,
        ...(body.options === undefined ? {} : { options: body.options }),
      },
      body.provider,
      parseAccount(body.account),
    );
  }

  /** The decision log, most recent first; `limit` is an integer, 1 to 500. */
  @Get('decisions')
  async list(@Query('limit') limit?: string): Promise<RoutingDecision[]> {
    return await this.decisions.list(parseLimit(limit));
  }

  @Get('decisions/page')
  page(@Query() query: Record<string, string | undefined>) {
    return this.decisions.page(readDecisionQuery(query, parseLimit(query.limit)));
  }

  @Get('decisions/trace')
  async trace(@Query('id') id?: string) {
    const key = readTraceId(id);
    const entries = await this.decisions.trace(key);
    return typeof key === 'number' && entries[0]?.requestId
      ? this.decisions.trace(entries[0].requestId)
      : entries;
  }

  @Get('pin')
  async getPin(): Promise<PinState> {
    return { provider: await this.pin.get() };
  }

  /** Pin every routed request to one Provider; `{ "provider": null }` clears it. */
  @Post('pin')
  @HttpCode(200)
  async setPin(
    @Body() body: { provider?: string | null },
    @Req() request: Request,
  ): Promise<PinState> {
    const provider = body?.provider;
    if (provider !== null && (typeof provider !== 'string' || !isActiveProviderName(provider))) {
      throw new BadRequestException(
        `provider must be one of ${activeProviderNames.join(', ')} or null`,
      );
    }
    await this.updatePin(provider, controlActor(request));
    return { provider };
  }

  @Delete('pin')
  async clearPin(@Req() request: Request): Promise<PinState> {
    await this.updatePin(null, controlActor(request));
    return { provider: null };
  }

  private async updatePin(provider: PinState['provider'], actor: string): Promise<void> {
    if (getHostedState()) {
      const pin = this.pin as HostedRoutingPin;
      if (provider === null) await pin.clear(actor);
      else await pin.set(provider, actor);
      return;
    }
    const pin = this.pin as RoutingPin;
    const before = pin.get();
    if (before === provider) return;
    if (provider === null) pin.clear();
    else pin.set(provider);
    await this.observations.change({
      category: 'pin',
      subject: 'Global routing pin',
      before,
      after: provider,
      actor,
    });
  }
}

/**
 * The /decisions page size: 50 by default, an integer from 1 to 500.
 *
 * A non-integer ("abc", "1.5") is a 400 instead of silently becoming a
 * whole number; a value below 1 becomes 1 and one above 500 becomes 500.
 */
/** A valid Account label from a request, or undefined when none was sent. */
export function parseAccount(account: unknown): string | undefined {
  if (account === undefined) return undefined;
  if (!isAccountName(account)) {
    throw new BadRequestException(
      'account must be a non-empty label of at most 64 characters, other than "__meta"',
    );
  }
  return account;
}

function parseLimit(limit: string | undefined): number {
  if (limit === undefined || limit === '') return 50;
  const parsed = Number(limit);
  if (!Number.isInteger(parsed)) {
    throw new BadRequestException('limit must be an integer');
  }
  return Math.min(Math.max(parsed, 1), MAX_DECISIONS_LIMIT);
}
