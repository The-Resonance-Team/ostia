import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type {
  UpstashBandwidthReport,
  UpstashInventoryReport,
  UpstashRedisActionRequest,
  UpstashRedisActionResult,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../../platform/identity/guards';
import {
  RequestContext,
  type RequestContextValue,
} from '../../../platform/identity/request-context';
import { isRecord } from '../../../record';
import type { UpstashAccountDocument } from '../connection/account';
import { UpstashConnectionStore } from '../connection/connection-store';
import { connectionError } from '../connection/upstash-connection.controller';
import { UpstashBandwidthService } from './bandwidth';
import { UpstashInventoryService } from './inventory';
import { UpstashRedisActions } from './redis-actions';

/**
 * `/upstash/products`: Redis, QStash and Vector reads plus data-plane Redis
 * commands for one Workspace.
 *
 * The management plane reads inventory and bandwidth; only the Redis command
 * endpoint uses the separate data-plane token.
 */
@Controller('upstash/products')
@UseGuards(TenantGuard, OperatorGuard)
export class UpstashProductsController {
  constructor(
    private readonly store: UpstashConnectionStore,
    private readonly inventoryService: UpstashInventoryService,
    private readonly bandwidthService: UpstashBandwidthService,
    private readonly redis: UpstashRedisActions,
    private readonly context: RequestContext,
  ) {}

  /** Redis, QStash and Vector inventory; each product read independently. */
  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(@Query('account') account?: string): Promise<UpstashInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document);
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** The free Redis bandwidth counters in scope. */
  @Get('bandwidth')
  @Header('Cache-Control', 'private, no-store')
  async bandwidth(@Query('account') account?: string): Promise<UpstashBandwidthReport> {
    const document = await this.require(account);
    try {
      return await this.bandwidthService.bandwidth(document);
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** One Redis command over the data plane. */
  @Post('redis/actions')
  @Header('Cache-Control', 'private, no-store')
  async redisAction(@Body() input: unknown): Promise<UpstashRedisActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter a Redis command.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.redis.act(document, input as unknown as UpstashRedisActionRequest);
    } catch (error) {
      throw connectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<UpstashAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose an Upstash account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown Upstash account.');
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
