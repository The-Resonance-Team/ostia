import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import type { RoutingScope } from '@ostia/contracts';
import { isAccountName } from '../credentials/credentials';
import { isCapability } from '../providers/capability';
import { isProviderName } from '../providers/provider';
import { isRecord } from '../record';
import { Flows } from './flows';
import { FlowPolicy } from './flow-policy';
import { ResourceRuns } from './resource-runs';

type ResourceScope = RoutingScope & { name: string };
function resource(input: unknown): ResourceScope {
  if (
    !isRecord(input) ||
    typeof input.provider !== 'string' ||
    !isProviderName(input.provider) ||
    !isAccountName(input.account) ||
    typeof input.capability !== 'string' ||
    !isCapability(input.capability) ||
    (input.operation !== 'create' && input.operation !== 'destroy') ||
    typeof input.name !== 'string' ||
    !input.name.trim() ||
    input.name.length > 255 ||
    typeof input.kind !== 'string' ||
    !/^[a-z][a-z0-9-]{0,79}$/.test(input.kind)
  )
    throw new BadRequestException('Provide a provider, account, service, action and resource');
  return {
    provider: input.provider,
    account: input.account,
    capability: input.capability,
    operation: input.operation,
    name: input.name.trim(),
    kind: input.kind,
  };
}

@Controller('flows')
export class FlowsController {
  constructor(
    private readonly flows: Flows,
    private readonly runs: ResourceRuns,
    private readonly policy: FlowPolicy,
  ) {}

  @Get()
  list() {
    return this.flows.list();
  }

  @Get('catalog')
  @Header('Cache-Control', 'private, no-store')
  catalog(@Query('view') view?: string) {
    return this.policy.catalog(view === 'all');
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.flows.get(id);
  }

  @Get(':id/runs')
  history(@Param('id') id: string) {
    return this.runs.list(id);
  }

  @Get(':id/runs/:run')
  detailRun(@Param('id') id: string, @Param('run') run: string) {
    return this.runs.get(id, run);
  }

  @Post(':id/runs')
  launch(
    @Param('id') id: string,
    @Body() input: unknown,
    @Headers('idempotency-key') key?: string,
  ) {
    if (!key || !/^[a-zA-Z0-9_-]{16,100}$/.test(key) || !isRecord(input))
      throw new BadRequestException('Provide an Idempotency-Key and a resource action');
    const options = input.options;
    if (
      options !== undefined &&
      (!isRecord(options) ||
        Object.entries(options).some(
          ([name, value]) =>
            !['jurisdiction', 'storageClass', 'location', 'group'].includes(name) ||
            typeof value !== 'string' ||
            !/^[a-zA-Z0-9_-]{1,100}$/.test(value),
        ))
    )
      throw new BadRequestException('Unsupported resource options');
    const credential = input.credential;
    if (credential !== undefined) {
      if (
        !isRecord(credential) ||
        (credential.permission !== 'read' && credential.permission !== 'read-write') ||
        typeof credential.expiresAt !== 'string' ||
        !(Date.parse(credential.expiresAt) > Date.now())
      )
        throw new BadRequestException('Provide a valid credential permission and expiration');
      return this.runs.launch(id, key, {
        scope: resource(input),
        options,
        credential: {
          permission: credential.permission,
          expiresAt: new Date(credential.expiresAt).toISOString(),
        },
      });
    }
    return this.runs.launch(id, key, { scope: resource(input), options });
  }

  @Post(':id/runs/:run/rollback')
  cleanup(@Param('id') id: string, @Param('run') run: string) {
    return this.runs.rollback(id, run);
  }

  @Post(':id/runs/:run/secret')
  @Header('Cache-Control', 'private, no-store')
  secret(@Param('id') id: string, @Param('run') run: string) {
    return this.runs.pickup(id, run);
  }

  @Post(':id/runs/:run/rotate')
  rotate(@Param('id') id: string, @Param('run') run: string) {
    return this.runs.rotate(id, run);
  }
}
