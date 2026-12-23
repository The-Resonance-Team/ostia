# Control center services

Current service map of the control center. Update this file when a service,
endpoint or host changes. Architecture decisions live in
[docs/adr/0007-control-center.md](../../docs/adr/0007-control-center.md).

## Runtime

```
 ┌─────────────┐                    ┌───────────────────────┐
 │ Browser     │                    │ MCP client            │
 │ (dashboard) │                    │ (opencode / orca)     │
 └──────┬──────┘                    └──────────┬────────────┘
        │ HTTPS + Vercel Auth                  │ stdio → HTTP
        ▼                                      ▼
 ┌───────────────────────────────────────────────────────────────┐
 │ Vercel: hub-control                <domain>   │
 │   /            static Next.js export (control/ui/out)         │
 │   /api/:path*  Bun function api/control - NestJS (sin1)        │
 └───────┬────────────────────────────────────────┬──────────────┘
         │ state ops (bearer)                     │ GET PROXY_STATUS_URL
         ▼                                        ▼
 ┌────────────────────────┐       ┌─────────────────────────────────────┐
 │ Cloudflare Worker      │       │ Cloudflare Tunnel control-proxy     │
 │ hub-control-state      │       │ <domain>       │
 │        │               │       │        │                            │
 │        ▼               │       │        ▼                            │
 │ D1 hub-control-state   │       │ cloudflared on hub-host              │
 │ quota, pin, rotation,  │       │        ▼                            │
 │ decisions, credentials │       │ 127.0.0.1:3308 (token required)      │
 └────────────────────────┘       └─────────────────────────────────────┘
                                                    ▲
 ┌──────────────────┐                               │ :3308
 │ MySQL client     │                               │
 │ (tailnet)        │                               │
 └────────┬─────────┘                               │
          │ :3307                                 │
          ▼                                       │
 ┌─────────────────────────────────────────────────┴──────────┐
 │ hub-host  -  Oracle A1, Always Free                          │
 │   control-proxy.service                                    │
 │     :3307  TCP relay (with metrics)                         │
 │     :3308  status server                                   │
 └───────────────────────────────────────┬────────────────────┘
                                         │ private VCN <private-address>
                                         ▼
                         ┌────────────────────────────────────────┐
                         │ MySQL HeatWave Free                   │
                         │ hub-host   <private-address>:3306     │
                         └────────────────────────────────────────┘

 Notifications:  API /notify ──▶ Cloudflare Email Worker  /  OCI ONS topic
 Admin:           ssh ubuntu@hub-host (Tailscale SSH)  -  no public ports
```

## Deploy and operations

```
 Deploy (manual, no Git link):
 ~/workspace/hub ──stage.py──▶ release dir tạm
   ──▶ vercel build (+ bunfig.toml patch) ──▶ vercel deploy --prebuilt --prod --skip-domain
   ──▶ verify candidate ──▶ vercel promote ──▶ production domain

 CI:
 xirothedev/hub ──push──▶ Vercel CI
   only tasks tagged "ci": control-api, control-ui, control-mcp, control-proxy, control-contracts

 Hosts:
 hub-host   oci-capacity-watcher (worktree ~/oci-watcher) ──terraform apply──▶ OCI Always Free
 hub-host      control-proxy + cloudflared + Tailscale SSH (no public ports)
```

### Operator workflow rollout

Apply D1 migrations `0002_operator_workflows.sql` and
`0003_hosted_accounts.sql` with the state Worker release ahead of the new
dashboard and API. The updated API uses the Worker’s quota batch operation. Existing credential ciphertext and quota counters are
assigned to the implicit default account. Named accounts use immutable
storage IDs so renaming a label keeps its credentials and counters. Update
the MySQL proxy to enable the upstream TCP status check in System health.

### Analytics coverage and the quota collector

Apply State Worker migration `0007_collector_runs.sql` and deploy the
updated Worker before the API that records collector runs. `GET /analytics`
answers the last collector attempt, success and redacted error with each
scope's status, reason, last measurement, samples in range and per-operation
route eligibility, so the dashboard never has to infer why a scope is
unmeasured. A successful run clears the stored error; a failed run keeps the
last success time.

## Endpoints and hosts

| What            | Where                                      | Access                                                         |
| --------------- | ------------------------------------------ | -------------------------------------------------------------- |
| Dashboard + API | `<domain>`                                 | Vercel Authentication, All Deployments                         |
| Proxy status    | `<domain>`                                 | `PROXY_STATUS_TOKEN` (query `token` or `x-proxy-status-token`) |
| Durable state   | Cloudflare Worker `hub-control-state` → D1 | Bearer `CONTROL_STATE_SECRET`                                  |
| MySQL proxy     | `hub-host:3307`                            | Tailnet only                                                   |
| MySQL           | `<private-address>:3306` (HeatWave Free)   | Private VCN, credentials from the client                       |
| Admin SSH       | `ubuntu@hub-host`                          | Tailscale SSH only                                             |

## Access keys and quota sampling

Apply State Worker migration `0004_access_keys.sql` and deploy the updated Worker before deploying the API. Set `CRON_SECRET` for the daily quota sampler. The management API stores R2 token identifiers for revocation and only a SHA-256 digest for gateway bearer tokens. The R2 secret derives from the Cloudflare token response and is returned only at issuance.

To make gateway calls available to application clients, expose a dedicated API ingress with `CONTROL_GATEWAY_ONLY=1` against the same durable state and set `NEXT_PUBLIC_CONTROL_GATEWAY_URL` to its public API base when building the dashboard. That ingress serves Web Search, Documentation Search and the health check. The administrative deployment retains its existing authentication. Each Unified Search key authorizes the chosen Search Flow and account scope. Control checks expiry and revocation on each request. Remote MCP uses a separate OAuth endpoint. [Remote MCP setup](../../apps/mcp/)
