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
  SupabaseActionResult,
  SupabaseActionRequest,
  SupabaseInventoryReport,
  SupabaseResourceDetail,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { SupabaseAccountDocument } from './account';
import { SupabaseConnectionStore } from './connection-store';
import { supabaseConnectionError } from './supabase-connection.controller';
import { SupabaseActions } from './products/actions';
import { SupabaseDetailService } from './products/detail';
import { SupabaseInventoryService } from './products/inventory';

/**
 * `/supabase/products`: project, storage and edge-function inventory, one
 * project's detail and the provider-owned bucket actions for one Workspace.
 */
@Controller('supabase/products')
@UseGuards(TenantGuard, OperatorGuard)
export class SupabaseProductsController {
  constructor(
    private readonly store: SupabaseConnectionStore,
    private readonly inventoryService: SupabaseInventoryService,
    private readonly detailService: SupabaseDetailService,
    private readonly actions: SupabaseActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(@Query('account') account?: string): Promise<SupabaseInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document);
    } catch (error) {
      throw supabaseConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
  ): Promise<SupabaseResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id);
    } catch (error) {
      throw supabaseConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<SupabaseActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter a Supabase action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actions.act(document, input as unknown as SupabaseActionRequest);
    } catch (error) {
      throw supabaseConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<SupabaseAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Supabase account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown Supabase account.');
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
