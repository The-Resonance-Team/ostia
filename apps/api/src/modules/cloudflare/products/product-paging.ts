import { BadRequestException } from '@nestjs/common';

/**
 * Opaque page cursors.
 *
 * Each product keeps its own upstream position: a page number for the page
 * products and the provider's own cursor for R2. The prefix records which,
 * so a cursor from one product cannot silently resume another.
 */
export function nextPageCursor(page: number): string {
  return `p:${page}`;
}

export function nextProviderCursor(cursor: string): string {
  return `c:${Buffer.from(cursor, 'utf8').toString('base64url')}`;
}

export function decodePageCursor(cursor?: string): number {
  if (cursor === undefined) return 1;
  const match = /^p:(\d+)$/u.exec(cursor);
  const page = match ? Number(match[1]) : NaN;
  if (!Number.isSafeInteger(page) || page < 1)
    throw new BadRequestException('Invalid inventory cursor');
  return page;
}

export function decodeProviderCursor(cursor?: string): string | undefined {
  if (cursor === undefined) return undefined;
  const match = /^c:([A-Za-z0-9_-]+)$/u.exec(cursor);
  if (!match) throw new BadRequestException('Invalid inventory cursor');
  return Buffer.from(match[1]!, 'base64url').toString('utf8');
}
