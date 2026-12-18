import { Controller, Get, Header, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { HttpClient } from '@nestjs/http-client';
import { OperatorGuard, TenantGuard } from '../platform/identity/guards';
import { RequestContext, type RequestContextValue } from '../platform/identity/request-context';
import { proxyStatusRequest, type ProxyStatus, type WorkspaceProxyStatus } from './proxy-status';

/**
 * The proxy's own metrics, scoped to the signed-in operator of this host's
 * Workspace. The proxy status server authenticates the API with a deployment
 * token; the browser only ever sees the Workspace-scoped view.
 */
@Controller('proxy')
@UseGuards(TenantGuard, OperatorGuard)
export class ProxyController {
  constructor(
    private readonly http: HttpClient,
    private readonly context: RequestContext,
  ) {}

  /** The proxy's metrics, or 503 when the proxy process is unreachable. */
  @Get('status')
  @Header('Cache-Control', 'private, no-store')
  async status(): Promise<WorkspaceProxyStatus> {
    const { url, headers } = proxyStatusRequest();
    try {
      const { data } = await this.http.get<ProxyStatus>(url.toString(), {
        headers,
        redirect: 'error',
      });
      return { ...data, workspace: this.workspace() };
    } catch {
      throw new ServiceUnavailableException('MySQL proxy status is unavailable');
    }
  }

  private workspace(): { id: string; slug: string } {
    const current = this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>;
    return { id: current.workspace.id, slug: current.workspace.slug };
  }
}
