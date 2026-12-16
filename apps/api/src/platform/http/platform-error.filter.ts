import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { toHttpError } from '../identity/http-error';

/**
 * Turns a platform domain failure into its HTTP answer.
 *
 * Key outages become 503 and never an empty Credential; unknown hosts become
 * 404; cross-tenant attempts become 403/401. Unexpected errors stay a generic
 * 500 so no internal detail leaks.
 */
@Catch()
export class PlatformErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const exception = toHttpError(error);
    response.status(exception.getStatus()).json(exception.getResponse());
  }
}
