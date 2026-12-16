import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ControlApiClient } from './control-client';
import { registerControlTools } from './tools';

/** The MCP server's name and version, as clients see them. */
export const SERVER_INFO = {
  name: 'control-center',
  version: '0.1.0',
} as const;

/** A control center MCP server whose tools call `api`. */
export function createControlServer(api: ControlApiClient = new ControlApiClient()): McpServer {
  const server = new McpServer(SERVER_INFO);
  registerControlTools(server, api);
  return server;
}
