import { describe, expect, test } from 'bun:test';
import {
  InvalidSlugError,
  normalizeSlug,
  provisionableSlug,
  ReservedSlugError,
  RESERVED_SLUGS,
  slugFromEmail,
} from './slug';

describe('slug', () => {
  test('normalizes case, spaces, punctuation and diacritics', () => {
    expect(normalizeSlug('  My   Workspace!! ')).toBe('my-workspace');
    expect(normalizeSlug('Cửa Hàng')).toBe('cua-hang');
    expect(normalizeSlug('--alpha--')).toBe('alpha');
  });

  test('accepts a normal DNS label', () => {
    expect(provisionableSlug('alpha')).toBe('alpha');
    expect(provisionableSlug('Alpha Workspace')).toBe('alpha-workspace');
    expect(provisionableSlug('a1-b2')).toBe('a1-b2');
  });

  test('rejects an empty or overlong name', () => {
    expect(() => provisionableSlug('!!!')).toThrow(InvalidSlugError);
    expect(() => provisionableSlug('a'.repeat(64))).toThrow(InvalidSlugError);
  });

  test('rejects every reserved hostname', () => {
    for (const reserved of RESERVED_SLUGS) {
      expect(() => provisionableSlug(reserved)).toThrow(ReservedSlugError);
    }
  });

  test('derives a slug from an email local part', () => {
    expect(slugFromEmail('Alpha.User@example.test')).toBe('alpha-user');
  });
});
