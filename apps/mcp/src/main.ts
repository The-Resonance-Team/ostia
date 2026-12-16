import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { controlApiUrl } from './config';
import { createControlServer } from './server';

// stdout is the MCP channel: every diagnostic goes to stderr.
const server = createControlServer();
const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`control-center MCP ready (control API: ${controlApiUrl()})`);
