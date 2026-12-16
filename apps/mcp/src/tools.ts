import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ControlApiClient } from './control-client';

/** The Provider names the control API knows; the API stays the validator. */
export const providerName = z
  .string()
  .min(1)
  .describe('Provider to pin the request to, e.g. cloudflare, oracle-cloud, vercel.');

/** A JSON object: the shape both `input` and `options` take. */
const jsonObject = z.record(z.string(), z.unknown());

/** The Account to narrow a request to; every Provider has a default one. */
const accountName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^(?!__meta$)[^/]+$/u, 'use the label as the dashboard shows it')
  .describe(
    'Account to use within each Provider, e.g. a second signup; the default account when omitted.',
  );

/** The Capability a request targets, e.g. `search` or `database`. */
const capabilityName = z
  .string()
  .min(1)
  .describe('The Capability to use, e.g. search, database, notifications, ai.');

/**
 * Register the control center tools on a server.
 *
 * Each tool is a thin call to the control API (`ControlApiClient`): the MCP
 * adapter never reaches a Provider itself, so it holds no credentials and the
 * API keeps owning routing, quotas and redaction. A failed call comes back as
 * an MCP tool error (`isError`) carrying the API's message.
 */
type ControlTools = Pick<ControlApiClient, 'notify' | 'act' | 'provision'> & {
  providers(): Promise<unknown>;
  inventory?(scope: { provider: string; capability: string; account: string }): Promise<unknown>;
} & Partial<Pick<ControlApiClient, 'networkConfig' | 'analytics' | 'whoami' | 'decisions'>>;

export function registerControlTools(server: McpServer, api: ControlTools): void {
  const analytics = api.analytics?.bind(api);
  if (analytics)
    server.registerTool(
      'quota_analytics',
      {
        title: 'Read quota analytics',
        description:
          'Compare stored quota observations by provider, service and account without refreshing provider data.',
        inputSchema: {
          provider: providerName.optional(),
          capability: capabilityName.optional(),
          account: accountName.optional(),
          from: z.string().optional(),
          to: z.string().optional(),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async (filters) =>
        run(async () => {
          const result = await analytics(filters);
          return { ...text(JSON.stringify(result)), structuredContent: result };
        }),
    );

  server.registerTool(
    'notify',
    {
      title: 'Send a notification',
      description:
        'Send a notification through the control center. Without a provider it is routed to the Provider with the most quota headroom; with one it is pinned there. Returns the recorded routing decision and the delivery id on success.',
      inputSchema: {
        message: z.string().min(1).max(4096).describe('The notification body to send.'),
        provider: providerName.optional(),
        account: accountName.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async ({ message, provider, account }) =>
      run(async () => {
        const result = await api.notify({ message, provider, account });
        return text(
          `Notification ${result.outcome} via ${result.provider ?? 'no provider'} (${result.reason})` +
            (result.delivery ? `, delivery ${result.delivery}` : ``) +
            `\n${JSON.stringify(result, null, 2)}`,
        );
      }),
  );

  const networkConfig = api.networkConfig?.bind(api);
  if (networkConfig)
    server.registerTool(
      'network_config',
      {
        title: 'Read network configuration',
        description:
          'Read the Provider network configuration from the control center, e.g. tunnel, DNS and proxy settings. Returns settings only - never credentials.',
        inputSchema: {},
        annotations: { readOnlyHint: true },
      },
      async () =>
        run(async () => {
          const config = await networkConfig();
          return text(JSON.stringify(config, null, 2));
        }),
    );

  server.registerTool(
    'providers',
    {
      title: 'List providers',
      description:
        'List the free-tier Providers the control center can dispatch to, with the capabilities each serves and whether it is configured. Never returns secret material.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      run(async () => {
        const providers = await api.providers();
        return text(JSON.stringify(providers, null, 2));
      }),
  );

  const inventory = api.inventory?.bind(api);
  if (inventory)
    server.registerTool(
      'inventory',
      {
        title: 'List resources in one authorized account',
        inputSchema: { provider: providerName, capability: capabilityName, account: accountName },
        annotations: { readOnlyHint: true },
      },
      async (scope) => run(async () => text(JSON.stringify(await inventory(scope), null, 2))),
    );

  server.registerTool(
    'act',
    {
      title: 'Run one act',
      description:
        'Run one operation (an Act depth) for a Capability through the control center, e.g. a web search or an AI prompt. Without a provider it is routed to the Provider with the most quota headroom; with one it is pinned there. Returns the routing decision (provider, capability, reason, outcome, detail).',
      inputSchema: {
        capability: capabilityName,
        input: jsonObject.describe(
          'The operation input as a JSON object, e.g. { "query": "..." } for search or { "message": "..." } for notifications.',
        ),
        provider: providerName.optional(),
        account: accountName.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async ({ capability, input, provider, account }) =>
      run(async () => {
        const result = await api.act({ capability, input, provider, account });
        return text(
          `Act ${result.outcome} via ${result.provider ?? 'no provider'} (${result.reason}) for ${result.capability}` +
            `\n${JSON.stringify(result, null, 2)}`,
        );
      }),
  );

  server.registerTool(
    'provision',
    {
      title: 'Provision a resource',
      description:
        "Create or destroy one resource through a Provider's Provision depth, e.g. a D1 database or an R2 bucket. Without a provider it is routed to the Provider with the most quota headroom; with one it is pinned there. Returns the routing decision and the resource it touched.",
      inputSchema: {
        capability: capabilityName,
        kind: z
          .string()
          .min(1)
          .describe(
            'The resource kind, e.g. d1-database; the adapter rejects a kind it does not own.',
          ),
        name: z
          .string()
          .min(1)
          .describe("The resource's name when creating, or its id when destroying."),
        action: z
          .enum(['create', 'destroy'])
          .describe('create a new resource, or destroy the one named by name.'),
        provider: providerName.optional(),
        account: accountName.optional(),
        options: jsonObject
          .optional()
          .describe('Non-secret options for the operation as a JSON object.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: true,
      },
    },
    async ({ capability, kind, name, action, provider, account, options }) =>
      run(async () => {
        const result = await api.provision({
          capability,
          kind,
          name,
          action,
          provider,
          account,
          options,
        });
        return text(
          `Provision ${result.outcome} via ${result.provider ?? 'no provider'} (${result.reason}) for ${result.capability}` +
            `\n${JSON.stringify(result, null, 2)}`,
        );
      }),
  );

  const whoami = api.whoami?.bind(api);
  if (whoami)
    server.registerTool(
      'whoami',
      {
        title: 'Inspect one account',
        description:
          'Report what the control center knows about one Account of a Provider and Capability: whether it is configured, its note and email, and each Credential field masked (never a full secret).',
        inputSchema: {
          provider: providerName,
          capability: capabilityName,
          account: accountName.optional(),
        },
        annotations: { readOnlyHint: true },
      },
      async ({ provider, capability, account }) =>
        run(async () => {
          const who = await whoami({ provider, capability, account });
          return text(JSON.stringify(who, null, 2));
        }),
    );

  const decisions = api.decisions?.bind(api);
  if (decisions)
    server.registerTool(
      'decisions',
      {
        title: 'Recent routing decisions',
        description:
          'Read the recent routing decisions (which Provider was chosen for which request and why), newest first.',
        inputSchema: {
          limit: z
            .number()
            .int()
            .min(1)
            .max(500)
            .optional()
            .describe('How many decisions to return; the API defaults to 50.'),
        },
        annotations: { readOnlyHint: true },
      },
      async ({ limit }) =>
        run(async () => {
          const result = await decisions(limit);
          return text(JSON.stringify(result, null, 2));
        }),
    );
}

/** A successful tool answer as plain text. */
function text(value: string) {
  return { content: [{ type: 'text' as const, text: value }] };
}

/** Run one tool body, turning a failure into an MCP tool error. */
async function run(body: () => Promise<ReturnType<typeof text>>) {
  try {
    return await body();
  } catch (error) {
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }
}
