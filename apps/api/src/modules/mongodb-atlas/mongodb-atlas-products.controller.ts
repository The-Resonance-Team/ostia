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
  AtlasActionResult,
  AtlasActionRequest,
  AtlasInventoryReport,
  AtlasResourceDetail,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { AtlasAccountDocument } from './account';
import { AtlasConnectionStore } from './connection-store';
import { atlasConnectionError } from './mongodb-atlas-connection.controller';
import { AtlasActions } from './products/actions';
import { AtlasDetailService } from './products/detail';
import { AtlasInventoryService } from './products/inventory';

/**
 * `/mongodb-atlas/products`: cluster inventory, one cluster's detail and the
 * provider-owned actions for one Workspace.
 */
@Controller('mongodb-atlas/products')
@UseGuards(TenantGuard, OperatorGuard)
export class AtlasProductsController {
  constructor(
    private readonly store: AtlasConnectionStore,
    private readonly inventoryService: AtlasInventoryService,
    private readonly detailService: AtlasDetailService,
    private readonly actions: AtlasActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(@Query('account') account?: string): Promise<AtlasInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document);
    } catch (error) {
      throw atlasConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
  ): Promise<AtlasResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id);
    } catch (error) {
      throw atlasConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<AtlasActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter an Atlas action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actions.act(document, input as unknown as AtlasActionRequest);
    } catch (error) {
      throw atlasConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<AtlasAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a MongoDB Atlas account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown MongoDB Atlas account.');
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
