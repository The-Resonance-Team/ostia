import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import type { WhoamiField, WhoamiResponse } from '@ostia/contracts';
import { isAccountName } from '../credentials/credentials';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { CAPABILITIES, isCapability } from '../providers/capability';
import { isActiveProviderName, activeProviderNames } from '../providers/provider';
import { SettingsStore } from './settings-store';

// The whoami answer is part of the shared HTTP contract.
export type { WhoamiField, WhoamiResponse };

/**
 * The mask keeps a value recognisable without revealing it: `sup…oken`.
 * Short values stay fully hidden, so a mask never shows most of a secret.
 */
export function maskValue(value: string): string {
  if (value.length < 8) return '•'.repeat(value.length);
  if (value.length < 14) return `${value.slice(0, 2)}…${value.slice(-2)}`;
  return `${value.slice(0, 3)}…${value.slice(-4)}`;
}

/**
 * What the control center knows about one Account, masked.
 *
 * Answers the account metadata and, for every declared Credential field of
 * the Capability, whether it is set, from where, and a short mask - never a
 * full value. This is the MCP-facing identity check (`whoami`).
 */
@Controller('whoami')
export class WhoamiController {
  constructor(
    private readonly settings: SettingsStore,
    private readonly credentials: CredentialAdapters,
  ) {}

  @Get()
  read(
    @Query('provider') provider?: string,
    @Query('capability') capability?: string,
    @Query('account') account?: string,
  ): WhoamiResponse {
    if (typeof provider !== 'string' || !isActiveProviderName(provider)) {
      throw new BadRequestException(`provider must be one of ${activeProviderNames.join(', ')}`);
    }
    if (typeof capability !== 'string' || !isCapability(capability)) {
      throw new BadRequestException(`capability must be one of ${CAPABILITIES.join(', ')}`);
    }
    if (account !== undefined && !isAccountName(account)) {
      throw new BadRequestException('account must be a valid account label');
    }
    const at = account ?? 'default';
    const summary = this.settings
      .accounts()
      .find((entry) => entry.provider === provider && entry.account === at);
    const fields = this.settings
      .fields()
      .filter(
        (entry) =>
          entry.provider === provider && entry.account === at && entry.capability === capability,
      );
    const configured = this.credentials.isConfigured(provider, capability, at);
    const values = configured ? this.credentials.get(provider, capability, at) : {};
    return {
      provider,
      capability,
      account: at,
      configured,
      metadata: { note: summary?.note ?? null, email: summary?.email ?? null },
      fields: fields.map((entry) => ({
        field: entry.field,
        source: entry.source,
        masked: values[entry.field] === undefined ? null : maskValue(values[entry.field]),
      })),
    };
  }
}
