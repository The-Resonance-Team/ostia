import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import {
  type AccessKeyCreate,
  type AccessKeyIssued,
  type AccessKeySummary,
  type GatewayOperation,
  type KeyAccountScope,
} from '@ostia/contracts';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { isAccountName } from '../credentials/credentials';
import { Flows } from '../flows/flows';
import { FlowPolicy, type GatewayFlow } from '../flows/flow-policy';
import { ResourceRuns } from '../flows/resource-runs';
import { isProviderName } from '../providers/provider';
import { ControlRecords } from '../operations/control-records';
import { isRecord } from '../record';
import { Router } from '../routing/router';
import { AccessKeyStore, grantsAccount, type KeyRecord } from './access-key-store';
import { KeyLifecycle } from './key-lifecycle';
import { KeyIssuanceScope } from './key-issuance-scope';
import { R2Access } from './r2-access';
import { searchResults } from './search-results';

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function operationScope(value: unknown): value is GatewayOperation {
  return value === 'search' || value === 'documentation';
}

function validate(input: unknown): AccessKeyCreate {
  if (
    !isRecord(input) ||
    typeof input.label !== 'string' ||
    !input.label.trim() ||
    input.label.trim().length > 80 ||
    typeof input.expiresAt !== 'string'
  )
    throw new BadRequestException('Provide a label and expiration time');
  const expiry = Date.parse(input.expiresAt);
  if (!Number.isFinite(expiry) || expiry <= Date.now())
    throw new BadRequestException('Expiration must be in the future');
  const common = { label: input.label.trim(), expiresAt: new Date(expiry).toISOString() };
  if (input.type === 'r2') {
    const { account, bucket, jurisdiction, permission } = input;
    if (
      input.allAccounts !== undefined ||
      input.accounts !== undefined ||
      !isAccountName(account) ||
      typeof bucket !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(bucket) ||
      (jurisdiction !== 'default' &&
        jurisdiction !== 'eu' &&
        jurisdiction !== 'us' &&
        jurisdiction !== 'fedramp') ||
      (permission !== 'read' && permission !== 'read-write')
    )
      throw new BadRequestException('Choose an R2 account, bucket, jurisdiction, and permission');
    if (input.createBucket !== undefined && input.createBucket !== true)
      throw new BadRequestException('Invalid bucket creation option');
    return {
      ...common,
      type: 'r2',
      account,
      bucket,
      jurisdiction,
      permission,
      ...(input.createBucket === true && { createBucket: true }),
    };
  }
  if (
    input.type !== 'gateway' ||
    !operationScope(input.operation) ||
    !Array.isArray(input.accounts) ||
    (input.allAccounts !== undefined && input.allAccounts !== true) ||
    (input.allAccounts === true ? input.accounts.length !== 0 : input.accounts.length === 0) ||
    input.accounts.length > 25
  )
    throw new BadRequestException('Choose an operation and one to 25 allowed accounts');
  const accounts = Array.from(
    new Map(
      input.accounts.map((scope: unknown) => {
        if (
          !isRecord(scope) ||
          typeof scope.provider !== 'string' ||
          !isProviderName(scope.provider) ||
          !isAccountName(scope.account)
        )
          throw new BadRequestException('Invalid provider account');
        return [
          JSON.stringify([scope.provider, scope.account]),
          { provider: scope.provider, account: scope.account },
        ] as const;
      }),
    ).values(),
  );
  return {
    ...common,
    type: 'gateway',
    operation: input.operation,
    accounts,
    ...(input.allAccounts === true ? { allAccounts: true as const } : {}),
  };
}

@Controller()
export class AccessKeysController {
  constructor(
    private readonly store: AccessKeyStore,
    private readonly r2: R2Access,
    private readonly credentials: CredentialAdapters,
    private readonly issuanceScope: KeyIssuanceScope,
    private readonly router: Router,
    private readonly flows: Flows,
    private readonly runs: ResourceRuns,
    private readonly records: ControlRecords,
    private readonly policy: FlowPolicy,
    private readonly lifecycle: KeyLifecycle,
  ) {}

  @Get('inventory/r2-details')
  @Header('Cache-Control', 'private, no-store')
  r2Details(
    @Query('account') account: unknown,
    @Query('bucket') bucket: unknown,
    @Query('jurisdiction') jurisdiction: unknown,
  ) {
    if (
      !isAccountName(account) ||
      typeof bucket !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(bucket) ||
      (jurisdiction !== 'default' &&
        jurisdiction !== 'eu' &&
        jurisdiction !== 'us' &&
        jurisdiction !== 'fedramp')
    )
      throw new BadRequestException('Choose a valid R2 bucket and account');
    return this.r2.details(account, bucket, jurisdiction);
  }

  @Get('access-keys')
  @Header('Cache-Control', 'private, no-store')
  list() {
    return this.lifecycle.list();
  }

  @Get('access-keys/issuance')
  @Header('Cache-Control', 'private, no-store')
  issuanceOptions(@Query('catalogId') catalogId: unknown, @Query('flowId') flowId: unknown) {
    return this.issuanceScope.options(catalogId, flowId);
  }

  @Post('access-keys')
  @Header('Cache-Control', 'private, no-store')
  async create(
    @Body() request: unknown,
    @Headers('idempotency-key') operationId?: string,
  ): Promise<AccessKeyIssued> {
    const body = await this.issuanceScope.normalize(request);
    const input = validate(body);
    const template = input.type === 'r2' ? 'r2' : input.operation;
    const catalogId = this.policy.id(template);
    if (isRecord(body) && body.catalogId !== undefined && body.catalogId !== catalogId) {
      throw new BadRequestException('Choose a matching catalog Flow');
    }
    const provisions = input.type === 'r2' && input.createBucket;
    this.policy.requireEnabled(
      catalogId,
      input.type === 'r2' ? (provisions ? 'new-bucket' : 'existing-bucket') : undefined,
    );
    if (
      input.type === 'r2' &&
      !this.policy.definition('r2')?.permissions.includes(input.permission)
    ) {
      throw new BadRequestException('This permission is unavailable for the R2 Flow');
    }
    const route = input.type === 'gateway' ? this.policy.route(input.operation) : undefined;
    if (input.type === 'gateway' && !route)
      throw new BadRequestException('Choose a supported Search Flow');
    input.catalogId = catalogId;
    const allowed =
      input.type === 'gateway' && route
        ? input.accounts.map((scope) => {
            const identity = this.issuanceScope.identity(route, scope);
            if (!identity)
              throw new BadRequestException(
                `${scope.provider} / ${scope.account} cannot run this operation`,
              );
            return { ...scope, identity };
          })
        : undefined;

    if (input.type === 'gateway' && input.allAccounts && route) {
      const { provider } = route;
      if (
        !this.credentials
          .accounts(provider)
          .some((account) => this.issuanceScope.identity(route, { provider, account }))
      )
        throw new BadRequestException(
          'Connect a compatible search account before issuing this key',
        );
    }

    const requestedFlow = isRecord(body) ? body.flowId : undefined;
    if (
      requestedFlow !== undefined &&
      (typeof requestedFlow !== 'string' || !/^[a-f0-9-]{36}$/u.test(requestedFlow))
    )
      throw new BadRequestException('Choose a valid Flow instance');
    if (
      (provisions || operationId !== undefined) &&
      !/^[a-zA-Z0-9_-]{16,100}$/u.test(operationId ?? '')
    )
      throw new BadRequestException('Provide a valid Idempotency-Key');
    const id = operationId ? digest(`key-issuance:${operationId}`).slice(0, 36) : undefined;
    const existing = requestedFlow ? await this.flows.get(requestedFlow) : undefined;
    if (existing && existing.catalogId !== catalogId)
      throw new BadRequestException('Choose a matching Flow');
    if (existing && input.type === 'r2' && existing.template === 'r2') {
      if (
        existing.scope.unavailable ||
        existing.scope.account !== input.account ||
        existing.scope.bucket !== input.bucket ||
        existing.scope.jurisdiction !== input.jurisdiction
      )
        throw new BadRequestException('Choose the resource associated with this Flow');
    } else if (existing && input.type === 'gateway' && existing.template === input.operation) {
      const bound = existing.scope.accounts;
      if (
        existing.scope.allAccounts !== (input.allAccounts === true) ||
        (!existing.scope.allAccounts &&
          (bound.some(({ unavailable }) => unavailable) ||
            bound.length !== allowed?.length ||
            !allowed?.every(({ provider, identity }) =>
              bound.some((scope) => scope.provider === provider && scope.accountId === identity),
            )))
      )
        throw new BadRequestException('Use the account grant associated with this Flow');
    } else if (existing) {
      throw new BadRequestException('Choose a matching Flow');
    }

    // Legacy, unbound native requests checked the bucket before creating a Flow.
    if (
      isRecord(request) &&
      request.type === 'r2' &&
      input.type === 'r2' &&
      !existing &&
      !provisions &&
      !operationId
    ) {
      const providerAccountId = this.flows.r2AccountId(input.account);
      const credentials = await this.r2.issue(input, undefined, undefined, providerAccountId);
      let registering = false;
      try {
        const flow = await this.flows.create(input, undefined, providerAccountId);
        return await this.flows.issueKey(flow, input, undefined, (keyId) => {
          registering = true;
          return this.registerNative(this.summary(input, flow.id, keyId), credentials);
        });
      } catch (error) {
        if (!registering)
          await this.r2.revoke(input.account, credentials.accountId, credentials.accessKeyId);
        throw error;
      }
    }

    if (input.type === 'r2' && provisions && !this.runs.r2ProvisionConfigured(input.account))
      throw new BadRequestException(
        'Configure R2 provisioning and the Control encryption key first',
      );
    const flow = existing ?? (await this.flows.create(input, id));
    if (input.type === 'r2' && provisions && operationId) {
      const run = await this.runs.launch(flow.id, operationId, {
        scope: {
          provider: 'cloudflare',
          account: input.account,
          capability: 'storage',
          kind: 'r2-bucket',
          operation: 'create',
          name: input.bucket,
        },
        options: { jurisdiction: input.jurisdiction },
        credential: {
          label: input.label,
          permission: input.permission,
          expiresAt: input.expiresAt,
        },
      });
      const entry = run.keyId && (await this.store.get(run.keyId));
      if (run.status !== 'completed' || !entry)
        throw new ServiceUnavailableException({
          message: 'Bucket and key issuance did not complete',
          flowId: flow.id,
          runId: run.id,
        });
      return {
        key: entry.key,
        runId: run.id,
        credentials: await this.runs.pickup(flow.id, run.id),
      };
    }
    return this.flows.issueKey(flow, input, operationId, async (keyId) => {
      const key = this.summary(input, flow.id, keyId);
      if (input.type === 'r2' && flow.template === 'r2')
        return this.issueNative(input, key, flow.scope.providerAccountId);
      if (input.type !== 'gateway' || !route)
        throw new BadRequestException('Choose a supported Search Flow');
      const token = `cg_${randomBytes(32).toString('base64url')}`;
      try {
        await this.store.insert({ key, allowed }, digest(token));
      } catch (error) {
        if (!(await this.store.get(keyId))) throw error;
      }
      return { key, credentials: { type: 'gateway', token, path: route.endpoint } };
    });
  }

  private async issueNative(
    input: Extract<AccessKeyCreate, { type: 'r2' }>,
    key: AccessKeySummary,
    providerAccountId: string,
  ): Promise<AccessKeyIssued> {
    const credentials = await this.r2.issue(input, undefined, undefined, providerAccountId);
    return this.registerNative(key, credentials);
  }

  private async registerNative(
    key: AccessKeySummary,
    credentials: Extract<AccessKeyIssued['credentials'], { type: 'r2' }>,
  ): Promise<AccessKeyIssued> {
    if (key.type !== 'r2') throw new BadRequestException('Choose a native R2 key');
    const providerToken = { accountId: credentials.accountId, tokenId: credentials.accessKeyId };
    try {
      await this.store.insert({ key, providerToken }, null);
    } catch (error) {
      // A timeout from hosted state can follow a successful insert.
      const entry = await this.store.get(key.id);
      if (entry) return { key: entry.key, credentials };
      await this.r2.revoke(key.account, credentials.accountId, credentials.accessKeyId);
      throw error;
    }
    return { key, credentials };
  }

  private summary(input: AccessKeyCreate, flowId: string, id: string): AccessKeySummary {
    return { ...input, flowId, id, createdAt: new Date().toISOString(), revokedAt: null };
  }

  @Delete('access-keys/:id')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  revoke(@Param('id') id: string) {
    return this.lifecycle.revoke(id);
  }

  @Post('access-keys/:id/rotate')
  @Header('Cache-Control', 'private, no-store')
  async rotate(@Param('id') id: string, @Body() body: unknown): Promise<AccessKeyIssued> {
    const entry = await this.store.get(id);
    if (!entry?.key.flowId || entry.key.revokedAt)
      throw new NotFoundException('Active Flow key not found');
    this.policy.requireEnabled(
      entry.key.catalogId ?? this.policy.id(entry.key.type === 'r2' ? 'r2' : entry.key.operation),
    );
    const flow = await this.flows.get(entry.key.flowId);
    const expiresAt = isRecord(body) ? body.expiresAt : undefined;
    const input =
      flow.template === 'r2'
        ? { ...entry.key, expiresAt, account: flow.scope.account, createBucket: undefined }
        : {
            ...entry.key,
            expiresAt,
            accounts: flow.scope.accounts.map(({ provider, account }) => ({ provider, account })),
          };
    const now = Date.now();
    const lock = await this.records.read<{ until: number }>('key-rotations', id);
    const version = lock?.version ?? 0;
    if (
      (lock?.value.until ?? 0) > now ||
      !(await this.records.write('key-rotations', id, version, { until: now + 120_000 }))
    )
      throw new ConflictException('This key is already being rotated');

    try {
      if ((await this.store.get(id))?.key.revokedAt)
        throw new ConflictException('This key has already been revoked');
      const successor = await this.create(input);
      let previousKeyRevoked = false;
      try {
        await this.revoke(id).catch(() => this.revoke(id));
        previousKeyRevoked = true;
      } catch {
        previousKeyRevoked = Boolean((await this.store.get(id).catch(() => null))?.key.revokedAt);
      }
      return { ...successor, rotation: { previousKeyId: id, previousKeyRevoked } };
    } finally {
      await this.records
        .write('key-rotations', id, version + 1, { until: 0 })
        .catch(() => undefined);
    }
  }

  @Post('gateway/:operation')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async gateway(
    @Param('operation') operation: string,
    @Headers('authorization') authorization: string | undefined,
    @Body() input: unknown,
  ) {
    const route = this.policy.gateway(`/gateway/${operation}`);
    if (!route) throw new NotFoundException('Search operation not found');
    const token = authorization?.match(/^Bearer (cg_[A-Za-z0-9_-]{43})$/)?.[1];
    const entry = token
      ? await this.store.authenticate(digest(token), new Date().toISOString())
      : null;
    if (!entry || entry.key.type !== 'gateway' || !entry.key.flowId)
      throw new UnauthorizedException('Invalid or expired gateway key');
    if (
      entry.key.operation !== route.template ||
      (entry.key.catalogId ?? this.policy.id(entry.key.operation)) !== route.id
    )
      throw new ForbiddenException('This operation is outside the grant');
    this.policy.requireEnabled(route.id);
    const allowed = this.allowedAccounts(route, entry);
    if (!isRecord(input)) throw new BadRequestException('Provide a JSON request body');
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 1024)
      throw new BadRequestException('Provide a query up to 1024 characters');
    const limit = input.limit ?? 5;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 25)
      throw new BadRequestException('Provide a result limit from 1 to 25');
    const result = await this.router.act(
      route.capability,
      route.template === 'search' ? { query: input.query, limit } : { query: input.query },
      undefined,
      undefined,
      allowed,
    );
    const requestId = await this.flows.recordSearch(entry.key.flowId, route, result);
    if (result.outcome === 'failed')
      throw new ServiceUnavailableException({
        message: 'No granted route completed the query',
        requestId,
      });
    return {
      requestId,
      results: searchResults(
        result.detail,
        route.template === 'search' ? 'web' : 'documentation',
      ).slice(0, limit),
    };
  }

  allowedAccounts(route: GatewayFlow, entry: KeyRecord) {
    return (provider: KeyAccountScope['provider'], account: string) => {
      const identity = this.issuanceScope.identity(route, { provider, account });
      return (
        !!identity &&
        grantsAccount(entry, this.credentials, route.capability, {
          provider,
          account,
        })
      );
    };
  }
}
