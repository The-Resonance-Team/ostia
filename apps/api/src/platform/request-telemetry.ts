import type { NextFunction, Request, Response } from 'express';
import type { Telemetry } from './telemetry';

/**
 * Log one line per completed request and count it.
 *
 * Only the method, path, status and duration are recorded: request bodies,
 * headers and query strings may carry credentials, so they never reach the log.
 */
export function requestTelemetry(telemetry: Telemetry) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const started = performance.now();
    const header = request.headers['x-request-id'];
    const requestId = (Array.isArray(header) ? header[0] : header) ?? crypto.randomUUID();
    response.setHeader('x-request-id', requestId);

    response.on('finish', () => {
      const durationMs = Math.round((performance.now() - started) * 100) / 100;
      telemetry.count('http.requests');
      telemetry.count('http.responses.' + response.statusCode);
      telemetry.log('info', 'http.request', {
        requestId,
        method: request.method,
        path: request.path,
        status: response.statusCode,
        durationMs,
      });
    });

    next();
  };
}
