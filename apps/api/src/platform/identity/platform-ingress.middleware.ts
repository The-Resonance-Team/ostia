import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { toHttpError } from './http-error';
import { Ingress } from './ingress';
import { RequestContext } from './request-context';

/**
 * Resolves host, Workspace and principal for every request and puts the
 * result in the request context. A failure stops the request here - before
 * any controller or tenant query runs.
 */
@Injectable()
export class PlatformIngressMiddleware implements NestMiddleware {
  constructor(
    private readonly ingress: Ingress,
    private readonly context: RequestContext,
  ) {}

  async use(request: Request, response: Response, next: NextFunction): Promise<void> {
    try {
      const resolved = await this.ingress.resolve({ headers: request.headers });
      this.context.run(resolved, next);
    } catch (error) {
      // Answer here: an error handed to Express from middleware would bypass
      // the Nest exception filter and become an HTML 500.
      const exception = toHttpError(error);
      response.status(exception.getStatus()).json(exception.getResponse());
    }
  }
}
