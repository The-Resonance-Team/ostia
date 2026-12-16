import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  Capability,
  McpAccessLevel,
  McpAuthorization,
  McpServiceDirectory,
  McpServiceScope,
  ProviderName,
} from '@ostia/contracts';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { FlowPolicy, MCP_FLOW } from '../flows/flow-policy';
import { isAccountName } from '../credentials/credentials';
import { ControlRecords } from '../operations/control-records';
import { CapabilityAdapterRegistry } from '../providers/capability-adapter-registry';
import { isCapability } from '../providers/capability';
import { isProviderName } from '../providers/provider';
import { isRecord } from '../record';
import { Router } from '../routing/router';
import { actPermission } from './mcp-policy';

function accessLevel(value: unknown): value is McpAccessLevel {
  return value === 'read' || value === 'write' || value === 'full';
}

@Controller('mcp-access')
export class McpAccessController {
  constructor(
    private readonly records: ControlRecords,
    private readonly credentials: CredentialAdapters,
    private readonly adapters: CapabilityAdapterRegistry,
    private readonly router: Router,
    private readonly policy: FlowPolicy,
  ) {}

  @Get('catalog')
  @Header('Cache-Control', 'private, no-store')
  catalog(@Headers('authorization') authorization?: string): McpServiceDirectory[] {
    this.requireBridge(authorization);
    this.policy.requireEnabled(MCP_FLOW);
    return this.directory();
  }

  @Post('grants')
  @Header('Cache-Control', 'private, no-store')
  async authorize(@Body() input: unknown, @Headers('authorization') authorization?: string) {
    this.requireBridge(authorization);
    this.policy.requireEnabled(MCP_FLOW);
    if (
      !isRecord(input) ||
      !accessLevel(input.level) ||
      typeof input.subject !== 'string' ||
      !input.subject ||
      input.subject.length > 320 ||
      typeof input.clientName !== 'string' ||
      !input.clientName ||
      input.clientName.length > 160 ||
      typeof input.clientId !== 'string' ||
      !input.clientId ||
      input.clientId.length > 500 ||
      !Array.isArray(input.services) ||
      input.services.length < 1 ||
      input.services.length > 100
    )
      throw new BadRequestException('Provide an MCP client identity and its approved services');
    const directory = this.directory();
    const services = input.services.map((scope: unknown): McpServiceScope => {
      if (
        !isRecord(scope) ||
        typeof scope.fullAccounts !== 'boolean' ||
        !Array.isArray(scope.accountIds) ||
        (scope.fullAccounts ? scope.accountIds.length !== 0 : scope.accountIds.length < 1)
      )
        throw new BadRequestException('Choose full accounts or specific accounts for each service');
      const service = directory.find(
        ({ provider, capability }) =>
          provider === scope.provider && capability === scope.capability,
      );
      if (
        !service ||
        scope.accountIds.some((id) => !service.accounts.some((account) => account.id === id))
      )
        throw new BadRequestException('The selected MCP service or account is unavailable');
      const { provider, capability } = service;
      return {
        provider,
        capability,
        fullAccounts: scope.fullAccounts,
        accountIds: [...new Set(scope.accountIds as string[])],
      };
    });
    if (
      new Set(services.map(({ provider, capability }) => `${provider}:${capability}`)).size !==
      services.length
    )
      throw new BadRequestException('Choose each provider and service once');
    const grant: McpAuthorization = {
      id: randomUUID(),
      clientId: input.clientId,
      clientName: input.clientName,
      subject: input.subject,
      level: input.level,
      services,
      createdAt: new Date().toISOString(),
      revokedAt: null,
    };
    if (!(await this.records.write('mcp-authorizations', grant.id, 0, grant)))
      throw new Error('MCP authorization identity conflict');
    return { id: grant.id };
  }

  @Get('authorizations')
  @Header('Cache-Control', 'private, no-store')
  async list() {
    return (await this.records.listAll<McpAuthorization>('mcp-authorizations'))
      .map(({ value }) => value)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  @Post('authorizations/:id/revoke')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(204)
  async revoke(@Param('id') id: string) {
    const entry = await this.records.read<McpAuthorization>('mcp-authorizations', id);
    if (!entry) throw new NotFoundException('MCP authorization not found');
    if (entry.value.revokedAt) return;
    await this.records.write('mcp-authorizations', id, entry.version, {
      ...entry.value,
      revokedAt: new Date().toISOString(),
    });
  }

  @Get('grants/:id')
  @Header('Cache-Control', 'private, no-store')
  async active(@Param('id') id: string, @Headers('authorization') authorization?: string) {
    this.requireBridge(authorization);
    await this.activeGrant(id);
    return { active: true };
  }

  @Post('invoke')
  @Header('Cache-Control', 'private, no-store')
  @HttpCode(200)
  async invoke(@Body() body: unknown, @Headers('authorization') authorization?: string) {
    this.requireBridge(authorization);
    if (!isRecord(body) || typeof body.grantId !== 'string' || !isRecord(body.input))
      throw new BadRequestException('Provide an MCP authorization and invocation');
    const grant = await this.activeGrant(body.grantId);
    const input = body.input;
    if (body.tool === 'providers') {
      return this.directory().flatMap((service) => {
        const accounts = service.accounts.filter(({ label }) =>
          this.allowed(grant, service.capability, service.provider, label),
        );
        return accounts.length
          ? [{ ...service, accounts: accounts.map(({ label }) => label) }]
          : [];
      });
    }
    const capability = body.tool === 'notify' ? 'notifications' : input.capability;
    if (typeof capability !== 'string' || !isCapability(capability))
      throw new BadRequestException('Choose a supported service');
    const { provider, account } = input;
    if (
      (provider !== undefined && (typeof provider !== 'string' || !isProviderName(provider))) ||
      (account !== undefined && !isAccountName(account))
    )
      throw new BadRequestException('Choose a valid provider and account');
    const allowed = (candidate: ProviderName, at: string) =>
      this.allowed(grant, capability, candidate, at);
    if (body.tool === 'inventory') {
      if (!this.policy.permitsMcp(grant.level, 'read'))
        throw new ForbiddenException('This operation requires Read access');
      if (
        typeof provider !== 'string' ||
        typeof account !== 'string' ||
        !allowed(provider, account)
      )
        throw new ForbiddenException('Choose an account in the MCP authorization');
      return this.adapters.find(provider, capability)?.inventory(account);
    }
    if (body.tool === 'notify') {
      if (!this.policy.permitsMcp(grant.level, 'write'))
        throw new ForbiddenException('This operation requires Write access');
      if (typeof input.message !== 'string' || !input.message.trim() || input.message.length > 4096)
        throw new BadRequestException('Provide a message up to 4096 characters');
      return this.router.notify({ message: input.message }, provider, account, allowed);
    }
    if (body.tool === 'act') {
      if (!isRecord(input.input)) throw new BadRequestException('Provide an operation input');
      const params = input.input;
      const permitsCandidate = (candidate: ProviderName, at: string) => {
        const permission = actPermission(candidate, capability, params);
        return (
          !!permission && this.policy.permitsMcp(grant.level, permission) && allowed(candidate, at)
        );
      };
      if (!this.hasCandidate(capability, provider, account, permitsCandidate))
        throw new ForbiddenException('The MCP authorization does not allow this operation');
      return this.router.act(capability, params, provider, account, permitsCandidate);
    }
    if (body.tool === 'provision') {
      if (
        (input.action !== 'create' && input.action !== 'destroy') ||
        typeof input.kind !== 'string' ||
        !/^[a-z][a-z0-9-]{0,79}$/u.test(input.kind) ||
        typeof input.name !== 'string' ||
        !input.name.trim() ||
        input.name.length > 255 ||
        (input.options !== undefined && !isRecord(input.options))
      )
        throw new BadRequestException('Provide a resource kind, name, and operation');
      if (!this.policy.permitsMcp(grant.level, input.action === 'destroy' ? 'delete' : 'write'))
        throw new ForbiddenException('The MCP authorization does not allow this operation');
      return this.router.provision(
        capability,
        { action: input.action, kind: input.kind, name: input.name, options: input.options },
        provider,
        account,
        undefined,
        allowed,
      );
    }
    throw new BadRequestException('Unknown MCP tool');
  }

  private async activeGrant(id: string) {
    this.policy.requireEnabled(MCP_FLOW);
    const grant = (await this.records.read<McpAuthorization>('mcp-authorizations', id))?.value;
    if (!grant || grant.revokedAt)
      throw new ForbiddenException('MCP authorization has been revoked');
    return grant;
  }

  private hasCandidate(
    capability: Capability,
    provider: ProviderName | undefined,
    account: string | undefined,
    allows: (provider: ProviderName, account: string) => boolean,
  ) {
    return this.adapters
      .list()
      .some(
        (adapter) =>
          adapter.capability === capability &&
          adapter.act &&
          (!provider || adapter.provider === provider) &&
          this.credentials
            .accounts(adapter.provider)
            .some((label) => (!account || account === label) && allows(adapter.provider, label)),
      );
  }

  private allowed(
    grant: McpAuthorization,
    capability: Capability,
    provider: ProviderName,
    account: string,
  ) {
    if (
      !this.credentials.accounts(provider).includes(account) ||
      !this.credentials.isConfigured(provider, capability, account)
    )
      return false;
    const id = this.credentials.accountIdentity(provider, account);
    return grant.services.some(
      (scope) =>
        scope.provider === provider &&
        scope.capability === capability &&
        (scope.fullAccounts || scope.accountIds.includes(id)),
    );
  }

  private directory(): McpServiceDirectory[] {
    return this.adapters.list().flatMap(({ provider, capability }) => {
      const accounts = this.credentials
        .accounts(provider)
        .filter((account) => this.credentials.isConfigured(provider, capability, account))
        .map((label) => ({ label, id: this.credentials.accountIdentity(provider, label) }));
      return accounts.length ? [{ provider, capability, accounts }] : [];
    });
  }

  private requireBridge(header: string | undefined) {
    const secret = process.env.CONTROL_MCP_BRIDGE_TOKEN;
    if (!secret || !header) throw new UnauthorizedException('MCP bridge credentials are required');
    const a = Buffer.from(header);
    const b = Buffer.from(`Bearer ${secret}`);
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new UnauthorizedException('Invalid MCP bridge credentials');
  }
}
