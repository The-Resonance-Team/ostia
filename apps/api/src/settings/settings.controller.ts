import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Param,
  Post,
  Put,
  Req,
  Query,
} from '@nestjs/common';
import type { Request } from 'express';
import type { ServiceCredentialUpdate } from '@ostia/contracts';
import { getHostedState } from '../hosted-state';
import { controlActor } from '../operations/actor';
import { Observations } from '../operations/observations';
import { CONTROL_API_URL } from '../config';
import { DEFAULT_ACCOUNT, isAccountName } from '../credentials/credentials';
import { CAPABILITIES, isCapability } from '../providers/capability';
import { isActiveProviderName } from '../providers/provider';
import { isRecord } from '../record';
import { publicProxyStatusUrl } from '../proxy/proxy-status';
import {
  SettingsStore,
  type AccountCreate,
  type AccountSummary,
  type AccountUpdate,
  type ControlSettings,
  type CredentialField,
  type CredentialUpdate,
} from './settings-store';

/** `GET /settings` and `PUT /settings/credentials`: the control center's runtime configuration. */
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsStore,
    private readonly observations: Observations,
  ) {}

  @Get()
  async read(): Promise<ControlSettings> {
    return await this.settings.settings(CONTROL_API_URL, publicProxyStatusUrl());
  }

  /**
   * Stores one Credential value and answers the field's state - never the
   * value. An empty value removes the file entry.
   */
  @Put('credentials')
  async update(@Body() body: CredentialUpdate, @Req() request: Request): Promise<CredentialField> {
    if (!isActiveProviderName(body?.provider)) {
      throw new BadRequestException('provider must name a known Provider');
    }
    if (body.account !== undefined && !isAccountName(body.account)) {
      throw new BadRequestException(
        'account must be a non-empty label of at most 64 characters and cannot be a reserved name',
      );
    }
    if (!(CAPABILITIES as readonly string[]).includes(body?.capability)) {
      throw new BadRequestException(`capability must be one of ${CAPABILITIES.join(', ')}`);
    }
    if (typeof body?.field !== 'string' || body.field === '') {
      throw new BadRequestException('field must be a non-empty string');
    }
    if (typeof body?.value !== 'string' || new TextEncoder().encode(body.value).length > 16384) {
      throw new BadRequestException('value must be a string (empty removes the field)');
    }
    try {
      const account = body.account ?? DEFAULT_ACCOUNT;
      const previous = this.settings
        .fields()
        .find(
          (field) =>
            field.provider === body.provider &&
            field.account === account &&
            field.capability === body.capability &&
            field.field === body.field,
        );
      const updated = await this.settings.updateCredential(body, controlActor(request));
      if (getHostedState()) return updated;
      await this.observations.change({
        category: 'credential',
        subject: `${body.provider} / ${account} / ${body.capability} / ${body.field}`,
        before: previous?.source ?? null,
        after: body.value ? `Saved (${updated.source})` : `Cleared (${updated.source})`,
        actor: controlActor(request),
      });
      return updated;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(error instanceof Error ? error.message : String(error));
    }
  }

  @Put('service-credentials')
  async saveService(@Body() body: unknown, @Req() request: Request): Promise<CredentialField[]> {
    if (
      !isRecord(body) ||
      typeof body.provider !== 'string' ||
      !isActiveProviderName(body.provider) ||
      typeof body.capability !== 'string' ||
      !isCapability(body.capability) ||
      !isAccountName(body.account) ||
      !Array.isArray(body.fields) ||
      body.fields.length < 1 ||
      body.fields.length > 16
    )
      throw new BadRequestException('Choose a provider, account, service, and credential fields');
    const encoder = new TextEncoder();
    const fields: ServiceCredentialUpdate['fields'][number][] = [];
    const names = new Set<string>();
    let totalBytes = 0;
    for (const entry of body.fields) {
      if (
        !isRecord(entry) ||
        typeof entry.field !== 'string' ||
        typeof entry.value !== 'string' ||
        names.has(entry.field)
      )
        throw new BadRequestException('Provide unique credential fields with string values');
      const bytes = encoder.encode(entry.value).length;
      totalBytes += bytes;
      if (bytes > 16_384 || totalBytes > 40_960)
        throw new BadRequestException('Credential fields exceed the service size limit');
      names.add(entry.field);
      fields.push({ field: entry.field, value: entry.value });
    }
    try {
      const actor = controlActor(request);
      const scope = { provider: body.provider, account: body.account, capability: body.capability };
      const saved = await this.settings.saveCredentials({ ...scope, fields }, actor);
      if (!getHostedState()) {
        await this.observations.change({
          category: 'credential',
          subject: `${scope.provider} / ${scope.account} / ${scope.capability}`,
          before: null,
          after: `Updated ${saved.length} fields`,
          actor,
        });
      }
      return saved;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(error instanceof Error ? error.message : String(error));
    }
  }

  @Post('service-credentials/share')
  @HttpCode(204)
  async shareService(@Body() body: unknown, @Req() request: Request) {
    if (
      !isRecord(body) ||
      !isActiveProviderName(body.provider) ||
      typeof body.capability !== 'string' ||
      !isCapability(body.capability) ||
      !isAccountName(body.account)
    )
      throw new BadRequestException('Choose a provider, account and service.');
    const actor = controlActor(request);
    await this.settings.shareCredentials(body.provider, body.capability, body.account, actor);
    if (!getHostedState())
      await this.observations.change({
        category: 'credential',
        subject: `${body.provider} / ${body.account}`,
        before: null,
        after: `Shared account credentials from ${body.capability}`,
        actor,
      });
  }

  /** Creates one Account under a Provider. */
  @Post('accounts')
  async createAccount(
    @Body() body: AccountCreate,
    @Req() request: Request,
  ): Promise<AccountSummary> {
    if (!isActiveProviderName(body?.provider)) {
      throw new BadRequestException('provider must name a known Provider');
    }
    if (!isAccountName(body?.account)) {
      throw new BadRequestException(
        'account must be a non-empty label of at most 64 characters and cannot be a reserved name',
      );
    }
    assertMetadata(body.note, body.email);
    try {
      const state = getHostedState();
      if (state) return await state.createAccount(body, controlActor(request));
      const account = this.settings.createAccount(body);
      await this.observations.change({
        category: 'account',
        subject: body.provider,
        before: null,
        after: `Created ${account.account}`,
        actor: controlActor(request),
      });
      return account;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(error instanceof Error ? error.message : String(error));
    }
  }

  /** Renames and/or re-annotates one Account; a rename moves its credentials. */
  @Put('accounts')
  async updateAccount(
    @Body() body: AccountUpdate,
    @Req() request: Request,
  ): Promise<AccountSummary> {
    if (!isActiveProviderName(body?.provider)) {
      throw new BadRequestException('provider must name a known Provider');
    }
    if (!isAccountName(body?.account)) {
      throw new BadRequestException(
        'account must be a non-empty label of at most 64 characters and cannot be a reserved name',
      );
    }
    if (body.renameTo !== undefined && !isAccountName(body.renameTo)) {
      throw new BadRequestException('renameTo must be a valid account label');
    }
    assertMetadata(body.note, body.email);
    try {
      const state = getHostedState();
      if (state) return await state.updateAccount(body, controlActor(request));
      const updated = this.settings.updateAccount(body);
      await this.observations.change({
        category: 'account',
        subject: body.provider,
        before: body.account,
        after:
          updated.account === body.account
            ? `Updated metadata for ${updated.account}`
            : `Renamed to ${updated.account}`,
        actor: controlActor(request),
      });
      return updated;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(error instanceof Error ? error.message : String(error));
    }
  }

  @Delete('accounts')
  @HttpCode(204)
  async deleteAccountQuery(@Query() params: AccountPath, @Req() request: Request): Promise<void> {
    await this.deleteAccount(params, request);
  }

  /** Deletes one Account and its credentials; the default account stays. */
  @Delete('accounts/:provider/:account')
  @HttpCode(204)
  async deleteAccount(
    @Param() { provider, account }: AccountPath,
    @Req() request: Request,
  ): Promise<void> {
    if (!isActiveProviderName(provider)) {
      throw new BadRequestException('provider must name a known Provider');
    }
    if (!isAccountName(account)) {
      throw new BadRequestException('account must be a valid account label');
    }
    try {
      const state = getHostedState();
      if (state) return await state.deleteAccount(provider, account, controlActor(request));
      this.settings.deleteAccount(provider, account);
      await this.observations.change({
        category: 'account',
        subject: provider,
        before: account,
        after: 'Deleted',
        actor: controlActor(request),
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(error instanceof Error ? error.message : String(error));
    }
  }
}

/** The path parameters of the Account routes. */
export type AccountPath = {
  readonly provider: string;
  readonly account: string;
};

function assertMetadata(note: unknown, email: unknown): void {
  for (const [name, value] of [
    ['note', note],
    ['email', email],
  ] as const) {
    if (value !== undefined && value !== null && typeof value !== 'string') {
      throw new BadRequestException(`${name} must be a string or null`);
    }
  }
}
