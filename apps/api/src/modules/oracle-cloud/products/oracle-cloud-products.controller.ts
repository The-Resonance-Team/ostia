import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type {
  OracleCloudBackupReport,
  OracleCloudInventoryReport,
  OracleCloudPublishRequest,
  OracleCloudPublishResult,
  OracleCloudRestoreRequest,
  OracleCloudRestoreResult,
  OracleCloudTopicDiscovery,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../../platform/identity/guards';
import { auditActor } from '../../../platform/identity/principal';
import {
  RequestContext,
  type RequestContextValue,
} from '../../../platform/identity/request-context';
import { isRecord } from '../../../record';
import { resolveOracleServiceScope, type OracleAccountDocument } from '../connection/account';
import { OracleCloudConnectionStore } from '../connection/connection-store';
import { discoverOracleTopics } from '../connection/discovery';
import { connectionError } from '../connection/oracle-cloud-connection.controller';
import { readOracleCompartmentScope } from '../connection/scope';
import { OracleCloudBackupService } from './backup-restore';
import { OracleCloudInventoryService } from './inventory';
import { OracleCloudNotificationsService } from './notifications';

/**
 * `/oracle-cloud/products`: the OCI read and action surface of one Workspace.
 *
 * Every request names its Account; the connection layer resolves the signing
 * principal and scope per Service (ADR 0018). Inventory is partial by design:
 * one denied service keeps the others' resources in the same answer.
 */
@Controller('oracle-cloud/products')
@UseGuards(TenantGuard, OperatorGuard)
export class OracleCloudProductsController {
  constructor(
    private readonly store: OracleCloudConnectionStore,
    private readonly inventoryService: OracleCloudInventoryService,
    private readonly notifications: OracleCloudNotificationsService,
    private readonly backups: OracleCloudBackupService,
    private readonly context: RequestContext,
  ) {}

  /** One page of the merged OCI inventory. */
  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventory(
    @Query('account') account?: string,
    @Query('capability') capability?: string,
    @Query('region') region?: string,
    @Query('compartment') compartment?: string,
    @Query('page') page?: string,
  ): Promise<OracleCloudInventoryReport> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose an Oracle Cloud account.');
    const document = await this.require(account);
    try {
      return await this.inventoryService.inventory(document, {
        account,
        ...(capability === undefined || capability === ''
          ? {}
          : {
              capability: capability as NonNullable<
                Parameters<typeof resolveOracleServiceScope>[1]
              >,
            }),
        ...(region === undefined || region === '' ? {} : { region }),
        ...(compartment === undefined || compartment === '' ? {} : { compartment }),
        ...(page === undefined || page === '' ? {} : { page }),
      });
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** Block and boot volume backups, partial when one list is denied. */
  @Get('backups')
  @Header('Cache-Control', 'private, no-store')
  async backupList(@Query('account') account?: string): Promise<OracleCloudBackupReport> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose an Oracle Cloud account.');
    const document = await this.require(account);
    try {
      return await this.backups.backups(document);
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** Restore one backup into a new volume. */
  @Post('backups/restore')
  @Header('Cache-Control', 'private, no-store')
  async restore(@Body() input: unknown): Promise<OracleCloudRestoreResult> {
    if (!isRecord(input)) throw new BadRequestException('Choose a backup to restore.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    if (account === undefined) throw new BadRequestException('Choose an Oracle Cloud account.');
    const document = await this.require(account);
    try {
      return await this.backups.restore(document, input as unknown as OracleCloudRestoreRequest);
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** Publish one message to an ONS topic. */
  @Post('notifications/publish')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async publish(@Body() input: unknown): Promise<OracleCloudPublishResult> {
    if (!isRecord(input) || typeof input.topicId !== 'string' || typeof input.message !== 'string')
      throw new BadRequestException('Enter a topic and a message.');
    const account = typeof input.account === 'string' ? input.account : undefined;
    if (account === undefined) throw new BadRequestException('Choose an Oracle Cloud account.');
    const document = await this.require(account);
    const configured = await this.store.capabilityFields(
      this.tenant().workspace.id,
      account,
      'notifications',
      this.actor(),
    );
    try {
      return await this.notifications.publish(
        document,
        input as unknown as OracleCloudPublishRequest,
        configured.oracleOnsTopicId,
      );
    } catch (error) {
      throw connectionError(error);
    }
  }

  /** ONS topics of one Account, with a warning instead of a lost list. */
  @Get('topics')
  @Header('Cache-Control', 'private, no-store')
  async topics(
    @Query('account') account?: string,
    @Query('compartment') compartment?: string,
  ): Promise<OracleCloudTopicDiscovery> {
    if (account === undefined || account === '')
      throw new BadRequestException('Choose an Oracle Cloud account.');
    const document = await this.require(account);
    const signing = resolveOracleServiceScope(document, 'notifications');
    const scope = readOracleCompartmentScope(
      compartment === undefined || compartment === '' ? signing.compartment : compartment,
      signing.resourceTenancy,
    );
    return await discoverOracleTopics(signing.signing, scope.compartment);
  }

  private async require(account: string): Promise<OracleAccountDocument> {
    const document = await this.store.read(this.tenant().workspace.id, account, this.actor());
    if (document === undefined) throw new BadRequestException('Unknown Oracle Cloud account.');
    return document;
  }

  private actor() {
    return auditActor(this.operator());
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
