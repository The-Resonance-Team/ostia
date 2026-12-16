# Control center MCP adapter

An MCP server that exposes the control center to agents (opencode, orca) as
tools. It is a thin adapter: every tool calls the control API over HTTP, so it
holds no Provider credentials and inherits the API's routing, quota and
redaction behavior. It speaks stdio, the transport an agent starts locally.

| Tool             | Inputs                                                                                                                      | Calls                   | Returns                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------- |
| `notify`         | `message`, optional `provider` (pin)                                                                                        | `POST /notify`          | The Routing decision and the delivery id on success       |
| `act`            | `capability`, `input` (JSON object), optional `provider` (pin)                                                              | `POST /act`             | The decision: provider, capability, reason, outcome, detail |
| `provision`      | `capability`, `kind`, `name`, `action` (`create`/`destroy`), optional `provider` (pin), optional `options` (JSON object) | `POST /provision`       | The decision plus the resource it created or destroyed     |
| `network_config` | none                                                                                                                        | `GET /network/config`   | The Provider network settings, never credentials          |
| `providers`      | none                                                                                                                        | `GET /providers`        | Each Provider's capabilities and whether it is configured |
| `decisions`      | optional `limit` (1-500)                                                                                                    | `GET /decisions?limit=` | The routing decision log, newest first                    |

### `act` and `provision`

`act` runs one operation for a Capability through the Provider that serves it
at its Act depth, e.g. `{ "capability": "search", "input": { "query": "bun sqlite" } }`
or `{ "capability": "notifications", "input": { "message": "hi" } }`.

`provision` creates or destroys one resource at a Provider's Provision depth,
e.g. `{ "capability": "database", "kind": "d1-database", "name": "my-db", "action": "create" }`.

Both route like `notify`: without a `provider` the request goes to the Provider
with the most quota headroom, with one it is pinned there. A request that
reaches a Provider but cannot run - no credentials, a rejected kind, a Provider
error - comes back as a normal result whose `outcome` is `failed` with the
reason in `detail`; the server does not crash. An unknown Capability or
Provider, or a bad body, is an MCP tool error carrying the API's `400` message.

A failed call comes back as an MCP tool error (`isError`) with the API's own
message; the server itself does not crash.

## Configuration

| Variable                 | Default                 | Meaning                              |
| ------------------------ | ----------------------- | ------------------------------------ |
| `CONTROL_API_URL`        | `http://127.0.0.1:3001` | Origin of the control API            |
| `CONTROL_API_TIMEOUT_MS` | `15000`                 | Per-request timeout for one API call |

## OpenCode

Add the server to your OpenCode configuration (the V2 `mcp.servers` shape;
OpenCode V1 uses the same fields under `mcp`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "control": {
        "type": "local",
        "command": ["bun", "/absolute/path/to/control/mcp/src/main.ts"],
        "environment": {
          "CONTROL_API_URL": "http://127.0.0.1:3001"
        }
      }
    }
  }
}
```

Start the control API first (`cd control/api && bun run start:dev`). OpenCode
names each tool after its server, so they appear as `control_notify`,
`control_act`, `control_provision`, `control_network_config`,
`control_providers` and `control_decisions`. Verify with `opencode mcp list`.

## Run

```sh
cd control/mcp
bun run start          # bun src/main.ts (stdio; waits for an MCP client)
```

## Checks and tests

```sh
cd control/mcp
bun run check          # format:check + lint + typecheck
bun test               # smoke test: boots the API on a spare port, lists and calls every tool
```

The smoke test (`test/smoke.test.ts`) starts `control/api` from source on a
free port with a temp data directory, connects a real MCP client to the stdio
server, lists the tools and calls each one, then stops the API and the client.


## Remote MCP with OAuth

The Worker serves Streamable HTTP at `/mcp`. Connect the MCP client to that URL to start OAuth. Sign in through the Control Cloudflare Access OIDC application. Select Read, Write or Full access, then services, providers and accounts. Review the grant and approve it. Operators can revoke connected clients from **MCP Access** in the dashboard.

| Access level | Operations within the selected scope |
| --- | --- |
| Read | Inventory, Search, Context7 documentation search and cache reads |
| Write | Send notifications, create resources and perform writes |
| Full access | Read, write and supported delete operations |

The **Full accounts** choice includes future eligible accounts for that service and provider. Individual selections are fixed to stable account IDs. The remote endpoint exposes scoped provider discovery, inventory, notify, act and provision tools.

### Worker configuration

- Bind a dedicated KV namespace as `OAUTH_KV` in `wrangler.jsonc` or the deployment configuration.
- Set `PUBLIC_URL` to the Worker origin and `CONTROL_API_URL` to the Control API base URL. Hosted Control uses a base ending in `/api`. For a Vercel deployment protected by Vercel Authentication, copy the project's automation bypass secret to the Worker as `VERCEL_AUTOMATION_BYPASS_SECRET`. [Vercel Protection Bypass for Automation](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation)
- Configure a Cloudflare Access OIDC application that permits the intended Control operators. Set its redirect URI to `<PUBLIC_URL>/callback`. Set `ACCESS_AUTHORIZATION_URL`, `ACCESS_TOKEN_URL`, `ACCESS_USERINFO_URL` and `ACCESS_CLIENT_ID` to that application's values. Store `ACCESS_CLIENT_SECRET` as a Worker secret.
- Set the same dedicated `CONTROL_MCP_BRIDGE_TOKEN` secret on the Worker and the Control API. The Worker validates MCP OAuth tokens and forwards authorized calls to Control over this separate bridge. Control loads the grant again on each invocation.
- Set `NEXT_PUBLIC_CONTROL_MCP_URL` to the full MCP URL in the dashboard build to display it on **MCP Access**.

Run `bun run build:remote` to check the Worker bundle.
