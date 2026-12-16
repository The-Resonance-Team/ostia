import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { isRecord } from '../../record';
import {
  CredentialStore,
  type CredentialAddress,
  type CredentialMetadata,
} from '../credentials/credential-store';
import { OperatorGuard, TenantGuard } from '../identity/guards';
import { auditActor } from '../identity/principal';
import { RequestContext, type RequestContextValue } from '../identity/request-context';

/**
 * Credential metadata and writes for the signed-in operator of this host's
 * Workspace. Reads answer metadata only; a value never leaves the store
 * through this surface.
 */
@Controller('credentials')
@UseGuards(TenantGuard, OperatorGuard)
export class CredentialsController {
  constructor(
    private readonly credentials: CredentialStore,
    private readonly context: RequestContext,
  ) {}

  @Get()
  async list(): Promise<CredentialMetadata[]> {
    return await this.credentials.list(this.tenant().workspace.id);
  }

  @Put()
  async put(@Body() body: unknown): Promise<CredentialMetadata> {
    const input = isRecord(body) ? body : {};
    if (typeof input.value !== 'string') {
      throw new BadRequestException('value must be a string');
    }
    return await this.credentials.put(
      addressOf(input, this.tenant().workspace.id),
      input.value,
      auditActor(this.operator()),
    );
  }

  @Post('rotate')
  async rotate(@Body() body: unknown): Promise<CredentialMetadata> {
    const input = isRecord(body) ? body : {};
    return await this.credentials.rotate(
      addressOf(input, this.tenant().workspace.id),
      auditActor(this.operator()),
    );
  }

  @Delete()
  @HttpCode(204)
  async remove(@Query() query: Record<string, unknown>): Promise<void> {
    await this.credentials.delete(
      addressOf(query, this.tenant().workspace.id),
      auditActor(this.operator()),
    );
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

/** Validates the address fields of a request body or query. */
function addressOf(input: Record<string, unknown>, workspaceId: string): CredentialAddress {
  const field = (name: string): string => {
    const value = input[name];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new BadRequestException(`${name} must be a non-empty string`);
    }
    return value;
  };
  return {
    workspaceId,
    provider: field('provider'),
    account: field('account'),
    capability: field('capability'),
    field: field('field'),
  };
}
