import { Catch, HttpStatus, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { CloudflareApiError } from '../connection/http';
import { R2PathDisabledError } from './r2-catalog';

/**
 * Maps Cloudflare product failures to HTTP answers without leaking a token.
 *
 * A catalog-disabled path is a conflict (the request is valid but the path is
 * off); an explicit 401/403 stays a permission answer; ambiguous upstream
 * failures become 502/504 so a caller never reads them as a rejection.
 */
@Catch(CloudflareApiError, R2PathDisabledError)
export class CloudflareErrorFilter implements ExceptionFilter {
  catch(error: CloudflareApiError | R2PathDisabledError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const status = statusOf(error);
    response.status(status).json({ statusCode: status, message: error.message });
  }
}

function statusOf(error: CloudflareApiError | R2PathDisabledError): number {
  if (error instanceof R2PathDisabledError) return HttpStatus.CONFLICT;
  switch (error.kind) {
    case 'unauthorized':
      return HttpStatus.UNAUTHORIZED;
    case 'forbidden':
      return HttpStatus.FORBIDDEN;
    case 'rate-limited':
      return HttpStatus.TOO_MANY_REQUESTS;
    case 'no-accounts':
      return HttpStatus.BAD_REQUEST;
    case 'timeout':
    case 'network':
      return HttpStatus.GATEWAY_TIMEOUT;
    case 'malformed':
    case 'upstream':
      return HttpStatus.BAD_GATEWAY;
  }
}
