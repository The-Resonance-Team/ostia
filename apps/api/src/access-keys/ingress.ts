import type { NextFunction, Request, Response } from 'express';
import type { FlowPolicy } from '../flows/flow-policy';
import { uiOrigins } from '../config';

export function accessIngress(hosted: boolean, policy: FlowPolicy) {
  return (request: Request, response: Response, next: NextFunction) => {
    const path = (hosted ? request.path.replace(/^\/api(?=\/)/iu, '') : request.path).toLowerCase();
    const gateway = policy.gateway(path.replace(/\/$/u, '')) !== undefined;
    if (process.env.CONTROL_GATEWAY_ONLY === '1' && !gateway && path !== '/health') {
      response.status(404).end();
      return;
    }
    if (gateway) {
      response.setHeader('Cache-Control', 'private, no-store');
      next();
      return;
    }
    if (
      /^\/(?:access-keys|flows|mcp-access\/authorizations|settings\/cloudflare-connection)(?:\/|$)/.test(
        path,
      )
    ) {
      const origin = request.get('origin');
      const validOrigin = hosted
        ? origin === `https://${request.get('host')}`
        : uiOrigins().includes(origin ?? '');
      if (origin && !validOrigin) {
        response.status(403).json({ message: 'Request must come from the Control dashboard' });
        return;
      }
    }
    next();
  };
}
