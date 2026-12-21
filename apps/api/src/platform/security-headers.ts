import type { NextFunction, Request, Response } from 'express';

/**
 * Headers every API response carries. A response that holds a secret also sets
 * its own `Cache-Control: private, no-store` on the route; HSTS is left to the
 * edge that terminates TLS for the tenant hosts.
 */
export function securityHeaders() {
  return (_request: Request, response: Response, next: NextFunction): void => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    next();
  };
}
