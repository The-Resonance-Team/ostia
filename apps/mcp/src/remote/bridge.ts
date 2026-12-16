import type {
  ActRouteResult,
  McpServiceDirectory,
  NotifyResult,
  ProvisionRouteResult,
} from '@ostia/contracts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { SERVER_INFO } from '../server';
import { registerControlTools } from '../tools';

export type BridgeConfig = {
  CONTROL_API_URL: string;
  CONTROL_MCP_BRIDGE_TOKEN: string;
  VERCEL_AUTOMATION_BYPASS_SECRET?: string;
};

export class BridgeError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function bridge<T>(env: BridgeConfig, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${env.CONTROL_API_URL.replace(/\/$/u, '')}/mcp-access/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${env.CONTROL_MCP_BRIDGE_TOKEN}`,
      'content-type': 'application/json',
      ...(env.VERCEL_AUTOMATION_BYPASS_SECRET && {
        'x-vercel-protection-bypass': env.VERCEL_AUTOMATION_BYPASS_SECRET,
      }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new BridgeError(
      error?.message ?? `Control returned HTTP ${response.status}`,
      response.status,
    );
  }
  return response.json() as Promise<T>;
}

export function catalog(env: BridgeConfig) {
  return bridge<McpServiceDirectory[]>(env, 'catalog');
}

export async function handleMcp(request: Request, env: BridgeConfig, grantId: string) {
  const call = <T>(tool: string, input: unknown) =>
    bridge<T>(env, 'invoke', { grantId, tool, input });
  const server = new McpServer(SERVER_INFO);
  registerControlTools(server, {
    providers: () => call('providers', {}),
    inventory: (input) => call('inventory', input),
    act: (input) => call<ActRouteResult>('act', input),
    notify: (input) => call<NotifyResult>('notify', input),
    provision: (input) => call<ProvisionRouteResult>('provision', input),
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}
