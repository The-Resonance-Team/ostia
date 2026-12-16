import { BadRequestException } from '@nestjs/common';
import type { DecisionQuery, RoutingScope } from '@ostia/contracts';
import { isCapability } from '../providers/capability';
import { isAccountName } from '../credentials/credentials';
import { isProviderName } from '../providers/provider';

export function readRoutingScope(query: Record<string, string | undefined>): RoutingScope {
  const { operation, capability, provider, account, kind } = query;
  if (
    operation !== 'notify' &&
    operation !== 'act' &&
    operation !== 'create' &&
    operation !== 'destroy'
  ) {
    throw new BadRequestException('operation must be notify, act, create, or destroy');
  }
  if (
    typeof capability !== 'string' ||
    !isCapability(capability) ||
    (operation === 'notify' && capability !== 'notifications')
  ) {
    throw new BadRequestException('Choose a capability supported by this operation');
  }
  if (provider !== undefined && !isProviderName(provider))
    throw new BadRequestException('Unknown provider');
  if (account !== undefined && !isAccountName(account))
    throw new BadRequestException('Invalid account');
  if (kind !== undefined && (typeof kind !== 'string' || kind.length > 100)) {
    throw new BadRequestException('Invalid resource kind');
  }
  return { operation, capability, provider, account, kind };
}

export function readDecisionQuery(
  query: Record<string, string | undefined>,
  limit: number,
): DecisionQuery {
  const { provider, capability, account, outcome } = query;
  if (provider !== undefined && !isProviderName(provider))
    throw new BadRequestException('Unknown provider');
  if (capability !== undefined && !isCapability(capability))
    throw new BadRequestException('Unknown capability');
  if (account !== undefined && !isAccountName(account))
    throw new BadRequestException('Invalid account');
  if (outcome !== undefined && outcome !== 'sent' && outcome !== 'failed') {
    throw new BadRequestException('outcome must be sent or failed');
  }
  const before = query.before === undefined ? undefined : Number(query.before);
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) {
    throw new BadRequestException('before must be a positive decision id');
  }
  const from = parseDate(query.from, 'from');
  const to = parseDate(query.to, 'to');
  if (from && to && from > to) throw new BadRequestException('from must be before to');
  return { before, limit, provider, capability, account, outcome, from, to };
}

export function readTraceId(value?: string): number | string {
  if (typeof value === 'string' && /^\d+$/u.test(value) && Number.isSafeInteger(Number(value))) {
    return Number(value);
  }
  if (typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(value)) {
    return value.toLowerCase();
  }
  throw new BadRequestException('Choose a valid request or decision id');
}

function parseDate(value: string | undefined, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new BadRequestException(`${field} must be a date-time`);
  }
  return new Date(value).toISOString();
}
