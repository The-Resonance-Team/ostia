import { describe, expect, test } from 'bun:test';
import type { NextFunction, Request, Response } from 'express';
import { securityHeaders } from './security-headers';

function run() {
  const headers = new Map<string, string>();
  let nexted = false;
  const response = { setHeader: (name: string, value: string) => headers.set(name, value) };
  const next: NextFunction = () => {
    nexted = true;
  };
  securityHeaders()({} as Request, response as unknown as Response, next);
  return { headers, nexted };
}

describe('securityHeaders', () => {
  test('forbids content sniffing and sends no referrer', () => {
    const { headers } = run();
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Referrer-Policy')).toBe('no-referrer');
  });

  test('passes the request on', () => {
    expect(run().nexted).toBe(true);
  });
});
