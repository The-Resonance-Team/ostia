import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type {
  NeonActionResult,
  NeonActionRequest,
  NeonInventoryReport,
  NeonResourceDetail,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { NeonAccountDocument } from './account';
import { NeonConnectionStore } from './connection-store';
import { neonConnectionError } from './neon-connection.controller';
import { NeonActions } from './products/actions';
import { NeonDetailService } from './products/detail';
import { NeonInventoryService } from './products/inventory';

/**
 * `/neon/products`: the Neon project inventory, one project's detail and the
 * provider-owned actions for one Workspace.
 *
 * Query and execute are configuration-only, so the actions endpoint answers
 * them as unsupported rather than pretending a SQL contract exists.
 */
@Controller('neon/products')
@UseGuards(TenantGuard, OperatorGuard)
export class NeonProductsController {
  constructor(
    private readonly store: NeonConnectionStore,
    private readonly inventoryService: NeonInventoryService,
    private readonly detailService: NeonDetailService,
    private readonly actions: NeonActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(@Query('account') account?: string): Promise<NeonInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document);
    } catch (error) {
      throw neonConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
  ): Promise<NeonResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id);
    } catch (error) {
      throw neonConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<NeonActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter a Neon action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actions.act(document, input as unknown as NeonActionRequest);
    } catch (error) {
      throw neonConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<NeonAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Neon account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown Neon account.');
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
