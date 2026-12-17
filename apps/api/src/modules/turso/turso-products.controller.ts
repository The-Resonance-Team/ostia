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
  TursoActionResult,
  TursoActionRequest,
  TursoInventoryReport,
  TursoResourceDetail,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../platform/identity/guards';
import { RequestContext, type RequestContextValue } from '../../platform/identity/request-context';
import { isRecord } from '../../record';
import type { TursoAccountDocument } from './account';
import { TursoConnectionStore } from './connection-store';
import { tursoConnectionError } from './turso-connection.controller';
import { TursoActions } from './products/actions';
import { TursoDetailService } from './products/detail';
import { TursoInventoryService } from './products/inventory';

/**
 * `/turso/products`: the organization database inventory, one database's
 * detail and the provider-owned actions for one Workspace.
 */
@Controller('turso/products')
@UseGuards(TenantGuard, OperatorGuard)
export class TursoProductsController {
  constructor(
    private readonly store: TursoConnectionStore,
    private readonly inventoryService: TursoInventoryService,
    private readonly detailService: TursoDetailService,
    private readonly actions: TursoActions,
    private readonly context: RequestContext,
  ) {}

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(@Query('account') account?: string): Promise<TursoInventoryReport> {
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document);
    } catch (error) {
      throw tursoConnectionError(error);
    }
  }

  @Get('resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('id') id: string,
    @Query('account') account?: string,
  ): Promise<TursoResourceDetail> {
    const document = await this.require(account);
    try {
      return await this.detailService.detail(document, id);
    } catch (error) {
      throw tursoConnectionError(error);
    }
  }

  @Post('actions')
  @Header('Cache-Control', 'private, no-store')
  async act(@Body() input: unknown): Promise<TursoActionResult> {
    if (!isRecord(input)) throw new BadRequestException('Enter a Turso action.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    const document = await this.require(account);
    try {
      return await this.actions.act(document, input as unknown as TursoActionRequest);
    } catch (error) {
      throw tursoConnectionError(error);
    }
  }

  private async require(account: string | undefined): Promise<TursoAccountDocument> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose a Turso account.');
    const document = await this.store.read(this.tenant().workspace.id, account, {
      kind: 'operator_user',
      id: this.operator().userId,
    });
    if (document === undefined) throw new BadRequestException('Unknown Turso account.');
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
