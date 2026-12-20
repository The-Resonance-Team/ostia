import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Post,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type {
  CloudflareActionRequest,
  CloudflareActionResult,
  CloudflareInventoryResponse,
  CloudflareProductCatalog,
  CloudflareProductId,
  CloudflareProductInventory,
  CloudflareResourceDetail,
  R2AccessKeyIssued,
  R2AccessKeyRequest,
  R2AccessKeySummary,
  R2BucketPolicy,
  R2BucketRun,
  R2BucketRunLaunch,
  R2BucketRunRequest,
  R2Jurisdiction,
  R2KeyPermission,
  R2KeyRotationRequest,
} from '@ostia/contracts';
import { OperatorGuard, TenantGuard } from '../../../platform/identity/guards';
import { auditActor } from '../../../platform/identity/principal';
import {
  RequestContext,
  type RequestContextValue,
} from '../../../platform/identity/request-context';
import { isRecord } from '../../../record';
import { CloudflareConnectionStore } from '../connection/connection-store';
import { CloudflareErrorFilter } from './cloudflare-error.filter';
import { isCloudflareProductId, productSummaries } from './product-catalog';
import { CloudflareProductActions } from './product-actions';
import { CloudflareProductDetails } from './product-detail';
import { CloudflareInventoryService } from './product-inventory';
import { R2Access } from './r2-access';
import { R2ProductCatalog } from './r2-catalog';
import { R2BucketRuns } from './r2-runs';

const JURISDICTIONS: readonly R2Jurisdiction[] = ['default', 'eu', 'us', 'fedramp'];

function jurisdiction(value: unknown): R2Jurisdiction | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !JURISDICTIONS.includes(value as R2Jurisdiction))
    throw new BadRequestException('Choose a valid R2 jurisdiction');
  return value as R2Jurisdiction;
}

function keyRequest(input: unknown): R2AccessKeyRequest {
  if (!isRecord(input)) throw new BadRequestException('Enter the key details');
  const { account, bucket, jurisdiction: selected, permission, label, expiresAt } = input;
  if (
    typeof bucket !== 'string' ||
    typeof selected !== 'string' ||
    typeof permission !== 'string' ||
    typeof label !== 'string' ||
    typeof expiresAt !== 'string'
  )
    throw new BadRequestException(
      'bucket, jurisdiction, permission, label and expiresAt are required',
    );
  return {
    ...(typeof account === 'string' && account !== '' && { account }),
    bucket,
    jurisdiction: selected as R2Jurisdiction,
    permission: permission as R2KeyPermission,
    label,
    expiresAt,
  };
}

/**
 * The Cloudflare product surface: inventory, detail and actions per product,
 * plus R2's policy and key lifecycle.
 *
 * Static R2 routes are declared before the `:product` routes so a product
 * name can never shadow them.
 */
@Controller('cloudflare/products')
@UseGuards(TenantGuard, OperatorGuard)
@UseFilters(CloudflareErrorFilter)
export class CloudflareProductsController {
  constructor(
    private readonly inventory: CloudflareInventoryService,
    private readonly details: CloudflareProductDetails,
    private readonly actions: CloudflareProductActions,
    private readonly r2: R2Access,
    private readonly runs: R2BucketRuns,
    private readonly r2Catalog: R2ProductCatalog,
    private readonly connection: CloudflareConnectionStore,
    private readonly context: RequestContext,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async catalog(): Promise<CloudflareProductCatalog> {
    const paths = this.r2Catalog.paths();
    const stored = await this.connection.read(
      this.tenant().workspace.id,
      auditActor(this.operator()),
    );
    return {
      configured: stored.tokens.length > 0,
      accountCount: new Set(stored.accounts.map(({ id }) => id)).size,
      products: productSummaries().map((product) =>
        product.id === 'r2' ? { ...product, paths } : product,
      ),
      r2: { paths },
    };
  }

  @Get('r2/policy')
  @Header('Cache-Control', 'private, no-store')
  async r2Policy(
    @Query('bucket') bucket: string | undefined,
    @Query('account') account: string | undefined,
    @Query('jurisdiction') selected: string | undefined,
  ): Promise<R2BucketPolicy> {
    if (typeof bucket !== 'string' || bucket === '')
      throw new BadRequestException('bucket is required');
    return await this.r2.policy(this.workspace(), this.actor(), {
      ...(account !== undefined && account !== '' && { account }),
      bucket,
      jurisdiction: jurisdiction(selected) ?? 'default',
    });
  }

  @Get('r2/keys')
  @Header('Cache-Control', 'private, no-store')
  async r2Keys(): Promise<R2AccessKeySummary[]> {
    return await this.r2.list(this.workspace());
  }

  @Post('r2/keys')
  @Header('Cache-Control', 'private, no-store')
  async r2Issue(@Body() input: unknown): Promise<R2AccessKeyIssued> {
    return await this.r2.issue(this.workspace(), this.actor(), keyRequest(input));
  }

  @Post('r2/keys/reconcile')
  @Header('Cache-Control', 'private, no-store')
  async r2ReconcileKeys(): Promise<{ resolved: number; unresolved: number }> {
    return await this.r2.reconcileIssues(this.workspace(), this.actor());
  }

  @Delete('r2/keys/:id')
  @Header('Cache-Control', 'private, no-store')
  async r2Revoke(@Param('id') id: string): Promise<R2AccessKeySummary> {
    return await this.r2.revoke(this.workspace(), this.actor(), id);
  }

  @Post('r2/keys/:id/rotate')
  @Header('Cache-Control', 'private, no-store')
  async r2Rotate(@Param('id') id: string, @Body() input: unknown): Promise<R2AccessKeyIssued> {
    if (
      input !== undefined &&
      input !== null &&
      (!isRecord(input) || (input.expiresAt !== undefined && typeof input.expiresAt !== 'string'))
    )
      throw new BadRequestException('expiresAt must be a date string');
    const request: R2KeyRotationRequest =
      isRecord(input) && typeof input.expiresAt === 'string' ? { expiresAt: input.expiresAt } : {};
    return await this.r2.rotate(this.workspace(), this.actor(), id, request);
  }

  @Post('r2/bucket-runs')
  @Header('Cache-Control', 'private, no-store')
  async r2Launch(@Body() input: unknown): Promise<R2BucketRunLaunch> {
    const request = keyRequest(input);
    return await this.runs.start(this.workspace(), this.actor(), request as R2BucketRunRequest);
  }

  @Get('r2/bucket-runs/:id')
  @Header('Cache-Control', 'private, no-store')
  async r2Run(@Param('id') id: string): Promise<R2BucketRun> {
    return await this.runs.get(this.workspace(), id);
  }

  @Post('r2/bucket-runs/:id/reconcile')
  @Header('Cache-Control', 'private, no-store')
  async r2Reconcile(@Param('id') id: string): Promise<R2BucketRun> {
    return await this.runs.reconcile(this.workspace(), this.actor(), id);
  }

  @Get('inventory')
  @Header('Cache-Control', 'private, no-store')
  async inventoryAll(
    @Query('account') account: string | undefined,
    @Query('jurisdiction') selected: string | undefined,
  ): Promise<CloudflareInventoryResponse> {
    const jurisdictionValue = jurisdiction(selected);
    return await this.inventory.all(this.workspace(), this.actor(), {
      ...(account !== undefined && account !== '' && { account }),
      ...(jurisdictionValue !== undefined && { jurisdiction: jurisdictionValue }),
    });
  }

  @Get('inventory/:product')
  @Header('Cache-Control', 'private, no-store')
  async inventoryOne(
    @Param('product') product: string,
    @Query('account') account: string | undefined,
    @Query('jurisdiction') selected: string | undefined,
    @Query('cursor') cursor: string | undefined,
  ): Promise<CloudflareProductInventory> {
    const jurisdictionValue = jurisdiction(selected);
    return await this.inventory.one(this.workspace(), this.actor(), this.product(product), cursor, {
      ...(account !== undefined && account !== '' && { account }),
      ...(jurisdictionValue !== undefined && { jurisdiction: jurisdictionValue }),
    });
  }

  @Get(':product/resources/:id')
  @Header('Cache-Control', 'private, no-store')
  async detail(
    @Param('product') product: string,
    @Param('id') id: string,
    @Query('account') account: string | undefined,
    @Query('jurisdiction') selected: string | undefined,
  ): Promise<CloudflareResourceDetail> {
    return await this.details.get(this.workspace(), this.actor(), this.product(product), id, {
      ...(account !== undefined && account !== '' && { account }),
      ...(jurisdiction(selected) !== undefined && { jurisdiction: jurisdiction(selected) }),
    });
  }

  @Post(':product/actions')
  @Header('Cache-Control', 'private, no-store')
  async action(
    @Param('product') product: string,
    @Body() input: unknown,
  ): Promise<CloudflareActionResult> {
    if (
      !isRecord(input) ||
      typeof input.action !== 'string' ||
      (input.resourceId !== undefined && typeof input.resourceId !== 'string') ||
      (input.input !== undefined && !isRecord(input.input))
    )
      throw new BadRequestException('action is required and resourceId/input must be objects');
    return await this.actions.run(this.workspace(), this.actor(), this.product(product), {
      action: input.action,
      ...(typeof input.resourceId === 'string' && { resourceId: input.resourceId }),
      ...(isRecord(input.input) && { input: input.input }),
    } as CloudflareActionRequest);
  }

  private product(value: string): CloudflareProductId {
    if (!isCloudflareProductId(value)) throw new BadRequestException('Unknown Cloudflare product');
    return value;
  }

  private workspace(): string {
    return this.tenant().workspace.id;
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
