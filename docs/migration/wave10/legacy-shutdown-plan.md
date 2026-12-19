# Wave 10 - legacy shutdown plan for Hub Control

> Status: **plan**, 2026-12-19. Nothing here has been executed. This document
> plans the shutdown; it changes nothing in Hub.
> Parent map: [The-Resonance-Team/ostia#1](https://github.com/The-Resonance-Team/ostia/issues/1);
> Wave 10 is the next map after the Wave 9 gate.
> Cutover gate: [The-Resonance-Team/ostia#18](https://github.com/The-Resonance-Team/ostia/issues/18)
> (Wave 9, breaking cutover for one tester).
> Owners: Product/maintainer, Platform/release, API/data.
> Source plan: `docs/specs/provider-first-saas-rewrite.md` in Hub (Wave 10),
> read at the pinned baseline.
> Baselines: [Wave 0.1 manifest](../wave0/01-baseline-manifest.md),
> [Wave 0.3 external baseline](../wave0/03-external-baseline.md).
> Cutover artifacts: [cutover runbook](../../runbooks/cutover.md),
> [Wave 9 key ledger](../wave9/key-ledger-template.md),
> [Wave 9 handoff report](../wave9/cutover-report-template.md).

## 1. Purpose and scope

Hub Control is the Vercel-hosted NestJS API and Next.js dashboard, with durable
state in a Cloudflare Worker and D1, a remote MCP Worker with OAuth, and a TCP
proxy in front of MySQL on the Hub OCI tenancy. Ostia replaces it. This plan
inventories every Control resource that has to be shut down, orders the phases,
defines rollback and evidence, and gives an operator a one-day checklist.

In scope:

- The Hub Control deployment and everything it owns: Vercel project, routes,
  crons, Workers, D1, KV, OAuth clients and grants, proxy, tunnel, MySQL use,
  secrets and repository references.
- Resources named in the Wave 0.1 manifest (`control/`) and the Wave 0.3
  external baseline outside `control/`.

Out of scope, with reasons:

- Hub shared infrastructure (the OCI tenancy, the A1 host, the GitHub runner,
  the ONS topic, the Vault vault, Terraform state, the base Cloudflare tunnel,
  the root lint/format/hooks, `@hub/tsconfig`). Control uses parts of it; Hub
  keeps it. Each stays item is a row marked `stays` in the inventory.
- Deleting the Hub `control/` source tree itself. The source plan says to
  update the Hub references before proposing to delete `control/`; this plan
  keeps the deletion in a separate cleanup PR after the references are gone
  (section 4, P5 step 10).
- Ostia's beta expansion, billing and subscriptions. They are the other half of
  Wave 10 and have their own map.

Hard constraints for the shutdown work:

- Hub is read-only until the maintainer executes the shutdown PRs after the
  gate. The operator never force-pushes or rewrites Hub history.
- No secret value, token, password, real hostname or deployment domain enters
  this repository or the shutdown record. Names, IDs, fingerprints and
  redacted evidence only.
- One writer at a time. Ostia's scheduler is the only writer after Wave 9;
  nothing in this plan may re-enable the Hub collector.

## 2. Preconditions and decision gate

### 2.1 Preconditions

Both must hold before any phase starts:

1. **The real cutover is signed off at gate #18.** The Wave 9 gate is not yet
   signed off: issue #18 is open as of 2026-12-19, and the real cutover day is
   still pending the staging bring-up, maintainer credentials, the tester
   sign-off and the scheduler writer lock
   ([Wave 9.3 map entry](https://github.com/The-Resonance-Team/ostia/issues/80)).
2. **Seven days of observation have passed after the sign-off.** The source
   plan recommends seven days. The window is seven consecutive 24-hour
   periods starting at the recorded gate sign-off time, not seven calendar
   dates.

If either fails, the shutdown does not open. There is no emergency variant
that skips the observation: the cost of waiting is a stale deployment, the
cost of a wrong shutdown is losing the only rollback path.

### 2.2 Decision gate: exact evidence

The gate record is a private operational note (or a redacted PR comment). It
is filled from the sources below and linked from the Wave 10 map issue.

| ID    | Evidence                         | Source                                                                          | Pass condition                                                                                                              | Owner              |
| ----- | -------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| DG-01 | Wave 9 gate decision for #18     | Issue #18 decision comment                                                      | Signed off by the product owner and cutover lead                                                                            | Product/maintainer |
| DG-02 | Tester sign-off                  | [Handoff report](../wave9/cutover-report-template.md) section "Tester sign-off" | Subdomain accepted and every client row accepted or deferred with an owner                                                  | Tester             |
| DG-03 | Key/grant ledger                 | [Key ledger](../wave9/key-ledger-template.md)                                   | Every row terminal (`revoked`, `retired`, `not-applicable`) or `blocked` with an owner and a follow-up ticket               | API/data           |
| DG-04 | Single scheduler writer          | `post-cutover.mjs` probe with `--expect one`                                    | Exactly one holder of the scheduler lock; the Hub collector is disabled                                                     | Platform/release   |
| DG-05 | Data reconciliation              | Wave 7 import report and the final snapshot                                     | Hub record counts match the imported counts, or every difference has a quarantine disposition                               | API/data           |
| DG-06 | Seven-day observation            | Section 2.3 daily records                                                       | Seven complete daily records, all pass                                                                                      | Platform/release   |
| DG-07 | Ostia availability in the window | Ostia observability dashboards                                                  | No unresolved incident; admin-path unavailability within the pro-rata SLO budget                                            | On-call            |
| DG-08 | Zero Hub Control usage           | Hub Vercel, Worker, MCP and proxy logs                                          | Zero requests and zero writes after the cutover timestamp, except recorded verification probes                              | Platform/release   |
| DG-09 | Archive readiness                | Section 4 (P4) manifest                                                         | D1 export restores with equal counts and checksums; KV and config exports verified; archive location and TTL recorded       | API/data           |
| DG-10 | People and access                | Private record                                                                  | Maintainer for Hub, Vercel, Cloudflare and OCI secret stores; product owner; platform/release; on-call available on the day | Product/maintainer |
| DG-11 | Redirect target approved         | Section 5                                                                       | `<ostia-docs-url>` approved and serving                                                                                     | Product/maintainer |
| DG-12 | Retention decision               | Section 4 (P4)                                                                  | Archive retention (proposed: 90 days) and archive owner recorded                                                            | Product/maintainer |

A gate row is `pass`, `fail` or `pending` with an owner. The shutdown opens
only when all twelve are `pass`. Any `fail` blocks the shutdown; any `pending`
needs a named owner and a date.

### 2.3 The seven-day observation record

Each day gets one row, filled at the same UTC time, in the private record.
The checks reuse the cutover probes and the deployed dashboards.

| Check                     | Source                                         | Pass condition                                                                                    |
| ------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Collector freshness       | Ostia analytics / collector runs               | Last success inside 2x the configured collector interval                                          |
| Scheduler writer          | Advisory-lock probe, `--expect one`            | Exactly one writer on every day                                                                   |
| Admin-path availability   | Ostia SLO dashboard                            | Unavailability within the pro-rata 99.5% monthly budget: at most 50 minutes total over the 7 days |
| Error budget and alerts   | Ostia alerts                                   | No unresolved 5xx or readiness alert                                                              |
| Hub Vercel requests       | Vercel project logs                            | 0 requests (record probe timestamps and subtract them)                                            |
| Hub state Worker requests | Cloudflare Worker analytics                    | 0 requests                                                                                        |
| Hub MCP Worker requests   | Cloudflare Worker analytics                    | 0 requests                                                                                        |
| Proxy connections         | Proxy status counters                          | 0 open connections                                                                                |
| Hub D1 writes             | `MAX(created_at)`, `MAX(updated_at)` per table | No value changes since the cutover timestamp                                                      |
| New grants or keys        | MCP Access list, D1 access keys, R2 token list | 0 new grants and 0 active keys                                                                    |
| Restore evidence          | Ostia backup age                               | Snapshot age within the RPO (24h) and the last restore test within the RTO (4h)                   |

The 50-minute figure is the 0.5% error budget of the draft 99.5% monthly SLO
applied pro rata to 168 hours: `0.005 x 168 h = 0.84 h = 50.4 min`. It is a
reading of the draft SLO in `docs/runbooks/slo.md`, not a new target.

Record template:

| Field                   | Value                                                  |
| ----------------------- | ------------------------------------------------------ |
| Observation start (UTC) | `[OPERATOR]` = gate sign-off time                      |
| Observation end (UTC)   | `[OPERATOR]` = start + 7 days                          |
| Daily rows completed    | `[OPERATOR]` 1-7                                       |
| Result                  | `[OPERATOR]` pass / fail                               |
| Evidence bundle         | `[OPERATOR]` archive path in the secret-managed bucket |

## 3. Resource inventory

### 3.1 How to read the inventory

- `Order` values are phases from section 4 (`P1` freeze, `P2` redirect,
  `P3` revoke, `P4` archive, `P5` delete). `stays` means the resource is not
  shut down because Hub keeps using it; the row records Control's part.
- `Owner` uses the plan roles: Product/maintainer, Platform/release, API/data,
  Frontend, Docs, QA.
- `In-use check` commands use placeholders. Values in angle brackets come from
  the maintainer's secret store or the private record, never from a committed
  file. Real hostnames and deployment domains are deliberately absent; the
  Hub checkout has them, this repository does not.
- `Evidence` is durable only when stored in the secret-managed archive or a
  redacted PR/issue comment. A `.scratch/` path is temporary.
- `Rollback` says what is possible at that row. Rows marked forward-fix cannot
  be undone; the Wave 9 rollback table already rules that a revoked native
  token is reissued, never restored.

### 3.2 External routes, DNS and domains (A)

| ID   | Resource                                                                                                    | Where it lives                                                                                                               | Owner                       | In-use check                                                                                                                | Shutdown action                                                                                                                        | Order          | Evidence                                                                                 | Rollback                                                                    |
| ---- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| A-01 | Control production domain `<control-domain>`                                                                | Assigned in Vercel project `hub-control`; DNS record in the zone for the parent domain (the zone is not named in Hub source) | Platform/release            | `dig +short '<control-domain>'`; Vercel Domains list; Vercel request logs; `curl -sI 'https://<control-domain>/api/health'` | Keep the name for the redirect, remove it from the Vercel project after the redirect is verified                                       | P2 -> P5       | DNS answers before/after, Vercel domain export, last-request timestamp, redirect headers | Re-add the domain and promote the archived production deployment            |
| A-02 | Generated deployment URLs (`*.vercel.app` production, preview and branch URLs)                              | Vercel project deployments                                                                                                   | Platform/release            | `vercel ls hub-control`; protection logs                                                                                    | Disable preview and branch deployments at freeze; delete deployments at delete except the archived production one until retention ends | P1 -> P5       | Deployment list with SHA, date, URL, state                                               | Redeploy the archived SHA                                                   |
| A-03 | Remote MCP endpoint (`<mcp-public-url>`: `/mcp`, `/callback`, `/.well-known/oauth-*`)                       | Worker `control-center-mcp`; `control/mcp/wrangler.jsonc`, `control/mcp/src/remote/worker.ts`                                | API/data + Platform/release | Worker analytics; `curl -sI '<mcp-public-url>/mcp'` (401 is healthy); grant list in MCP Access                              | Stop new sign-ins at freeze, revoke grants, remove the route and delete the Worker                                                     | P1 -> P3 -> P5 | Worker metrics export, grant list with IDs, revocation timestamps                        | Redeploy the Worker from the archive; grants are re-consented, not restored |
| A-04 | Proxy status endpoint `<proxy-status-url>` (`/proxy/status` through the Control tunnel)                     | Tunnel `control-proxy`; `control/proxy/README.md`, `infra/ARCHITECTURE.md`                                                   | Platform/release            | Tunnel dashboard connections; `curl -sS '<proxy-status-url>'`; API `GET /proxy/status` 200 vs 503                           | Revoke the status token, remove the tunnel DNS route, delete the tunnel after the proxy stops                                          | P3 -> P5       | Tunnel config export, status JSON before/after                                           | Recreate the tunnel route and token                                         |
| A-05 | Worker dev endpoints (`workers.dev`) for `hub-control-state` (and the MCP Worker if it has no custom route) | `control/state/wrangler.json` sets `workers_dev: true`; `control/mcp/wrangler.jsonc`                                         | Platform/release            | `wrangler deployments list`; unauthenticated request returns 401                                                            | Delete with the Workers; no separate DNS record                                                                                        | P5             | Worker list before/after, 404 after deletion                                             | Redeploy the Worker                                                         |
| A-06 | **Kept redirect from Hub** (the one link that stays)                                                        | A redirect rule on `<control-domain>` to `<ostia-docs-url>`; see section 5                                                   | Product/maintainer          | `curl -sI 'https://<control-domain>/'` shows 301/308 and the Location header                                                | Create before removing the Vercel domain; keep it after every other resource is gone                                                   | P2, then stays | curl output, redirect rule export                                                        | Remove the rule (the name then 404s)                                        |

### 3.3 Vercel project and deployments (B)

| ID   | Resource                                                                                                         | Where it lives                                                                                 | Owner                       | In-use check                                                           | Shutdown action                                                                                                           | Order          | Evidence                                                                                          | Rollback                                |
| ---- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------- |
| B-01 | Vercel project `hub-control` (scope `xirothedev`)                                                                | Vercel; configured by `vercel.json`, `api/control.mjs`, `control/README.md`                    | Platform/release            | `vercel project inspect hub-control`; `vercel project ls`              | Disconnect the Git integration at freeze; delete the project at delete after the domain has moved                         | P1 -> P5       | Project settings export: framework, root directory, build and install commands, region, env names | Recreate and deploy the archived SHA    |
| B-02 | Production deployment(s) serving the Control domain                                                              | Vercel deployments                                                                             | Platform/release            | `vercel ls hub-control`; production domain assignment                  | Record deployment ID, SHA and build log; stop promoting; keep until retention ends; then delete with the project          | P1 -> P4 -> P5 | Deployment ID, SHA, build log, source archive                                                     | `vercel promote <deployment>`           |
| B-03 | Vercel cron `/api/sample-credentials`, schedule `0 20 * * *`                                                     | Root `vercel.json` (the Git-driven project config)                                             | API/data + Platform/release | Vercel cron logs; D1 sampler records; project cron list                | Remove or disable at freeze; confirm zero invocations for the window; delete with the project                             | P1 -> P5       | Cron log export, config diff                                                                      | Re-add the cron and redeploy            |
| B-04 | Vercel cron `/api/sample-quotas`, schedule `0 0 * * *`                                                           | `control/deploy/vercel.json` (manual deploy path; the root config has only sample-credentials) | API/data + Platform/release | Project cron list (it may not exist on the project)                    | Confirm absent, or remove it; retire the staged config at delete                                                          | P1 -> P5       | Project cron list                                                                                 | Re-stage from `control/deploy/stage.py` |
| B-05 | Vercel function `api/control` (`api/control.mjs` re-exports `control/api/dist/vercel.js`; `/api/:path*` rewrite) | Root `api/control.mjs`, `control/api/src/vercel.ts`, `vercel.json`                             | Platform/release + API/data | Function invocations; `curl -sI 'https://<control-domain>/api/health'` | Freeze the deployment, then delete with the project                                                                       | P1 -> P5       | Region `sin1`, bundle digest, 30-day invocation count                                             | Redeploy the archived SHA               |
| B-06 | Deployment protection (Vercel Authentication for All Deployments) and the automation bypass secret               | Vercel project settings; bypass secret also in the MCP Worker                                  | Platform/release            | Unauthenticated request gets the login page; project settings          | Keep protection on until deletion; delete the bypass secret at revoke; never turn protection off while the project exists | P3 -> P5       | Settings export, bypass secret name list                                                          | Re-enable protection                    |
| B-07 | Vercel CI for `@hub/control-*` tasks (every Control task tagged `ci` on push)                                    | `control/*/turbo.json` task tags; Vercel project build settings                                | Platform/release            | Vercel deployment logs; local `bunx turbo run check --dry=json`        | Stops when the Git connection is removed at freeze                                                                        | P1             | Last Vercel CI run log                                                                            | Reconnect the repository                |

### 3.4 GitHub Actions workflows and schedules (C)

| ID   | Resource                                                                                                                                    | Where it lives                          | Owner                       | In-use check                                                                                                                     | Shutdown action                                                                                                                  | Order    | Evidence                                                                         | Rollback             |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------- | -------------------- |
| C-01 | Control steps in `.github/workflows/ci.yml` (Playwright install in `control/ui`, `check:access-flows`, affected turbo gates)                | Hub workflow `ci.yml`                   | Platform/release            | `gh run list --workflow=ci.yml --repo xirothedev/hub`; grep the workflow                                                         | Remove Control-only steps and the `ci-fallback` habit in a Hub PR after Ostia owns the checks                                    | P4 -> P5 | Final green run, removal PR                                                      | Revert the Hub PR    |
| C-02 | Control path filter and tear step in `.github/workflows/testing-experimental.yml` (`control/api/**`, `bun run --cwd control/api test:tear`) | Hub workflow `testing-experimental.yml` | Platform/release            | `gh run list --workflow=testing-experimental.yml --repo xirothedev/hub`; job log step name                                       | Remove the path and the step; keep the workflow for payment-gateway and Bombadil. The daily `41 3 * * *` schedule stays (shared) | P4 -> P5 | Last run, removal PR                                                             | Revert the Hub PR    |
| C-03 | `.github/workflows/control-quota-review.yml` (weekly `20 2 * * 1`, dispatch; runs `control/scripts/review-quota-sources.py`)                | Hub workflow                            | Platform/release + API/data | `gh workflow list --repo xirothedev/hub`; `gh run list --workflow=control-quota-review.yml`; cached `.quota-review/sources.json` | Disable at freeze; ensure Ostia has its own quota review before deletion; delete the workflow and the Hub script                 | P1 -> P5 | Last run, cache content (URLs only), Ostia successor link or accepted retirement | `gh workflow enable` |
| C-04 | `.github/workflows/actions.lock` pins used by the Control workflows                                                                         | Hub workflow lock                       | Platform/release            | Used by every Hub workflow                                                                                                       | **stays**: Hub keeps its action pins for its other workflows                                                                     | stays    | n/a                                                                              | n/a                  |

### 3.5 OAuth clients and redirect URIs (D)

| ID   | Resource                                                                                                         | Where it lives                                                                                                  | Owner                                 | In-use check                                                                 | Shutdown action                                                                      | Order          | Evidence                                                                     | Rollback                                              |
| ---- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------- |
| D-01 | Cloudflare Access OIDC application for remote MCP (`ACCESS_CLIENT_ID`, redirect URI `<mcp-public-url>/callback`) | Cloudflare Zero Trust; `control/mcp/README.md`; `control/mcp/src/remote/access-identity.ts`                     | Platform/release + Product/maintainer | Zero Trust app list; Worker sign-in flow; Access audit log                   | Disable new sign-ins at freeze, delete the app at delete                             | P1 -> P3 -> P5 | App config export (redirect URI, policy names, client ID), audit log         | Recreate the app; the client secret is reissued       |
| D-02 | MCP OAuth authorizations (`mcp-authorizations` records in D1, consent keys `control-consent:*` in KV)            | `control/api/src/mcp-access/mcp-access.controller.ts`; `control/mcp/src/remote/worker.ts`; dashboard MCP Access | API/data                              | MCP Access list; D1 query on the authorization table; `wrangler kv key list` | Export the list, revoke every grant, confirm old tokens are rejected, then delete KV | P3 -> P5       | Grant IDs, client names, subject labels, scope counts, revocation timestamps | Clients re-consent; a revoked grant is never restored |
| D-03 | OAuth dynamic client registrations                                                                               | KV namespace bound as `OAUTH_KV`                                                                                | Platform/release                      | `wrangler kv key list --namespace-id <oauth-kv-namespace-id>`                | Export key names and metadata, delete with the namespace                             | P4 -> P5       | Key inventory (no token values)                                              | Clients re-register                                   |
| D-04 | Hub gateway API keys and native R2 tokens (`access_keys` table; Wave 9 ledger)                                   | D1 migration `0004_access_keys.sql`; `control/api/src/access-keys/*`; Wave 9 ledger                             | API/data                              | D1 active-key count = 0; R2 token list; ledger roll-up                       | Confirm all revoked; revoke any survivor; export metadata                            | P3             | Ledger roll-up, D1 count, Provider revocation confirmations                  | Reissue through Ostia, never restore                  |
| D-05 | Client-side MCP registrations (OpenCode `mcp.servers.control`, other agent clients)                              | User-scoped client config, not tracked in Hub                                                                   | API/data                              | `opencode mcp list` on each operator machine                                 | Remove the Control server entries; Ostia ships its own setup                         | P3 -> P5       | Client config names only                                                     | Re-add from the archived snippet                      |
| D-06 | Vercel Authentication as the dashboard/API identity gate (the Vercel team identity stays)                        | Vercel project settings; same setting as B-06                                                                   | Platform/release                      | Unauthenticated request gets the login page                                  | Keep until the project is deleted; no separate OAuth client to revoke                | P5             | Settings export                                                              | n/a (the project is gone)                             |

### 3.6 Secrets and keys, names only (E)

No value, token or password appears in this table or in any evidence.

| ID   | Resource                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Where it lives                                                                                             | Owner                                 | In-use check                                                                                  | Shutdown action                                                                                                                                            | Order    | Evidence                                                 | Rollback                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------- | -------------------------------------------------------------------- |
| E-01 | Vercel project environment and secrets: `CONTROL_STATE_URL`, `CONTROL_STATE_SECRET`, `CONTROL_STATE_ENCRYPTION_KEY`, `CRON_SECRET`, `CONTROL_MASTER_KEY`, `CONTROL_CREDENTIALS_FILE`, `CONTROL_DATA_DIR`, `CONTROL_NETWORK`, `CONTROL_QUOTAS`, `CONTROL_GATEWAY_ONLY`, `CONTROL_EMAIL_ALLOWED_ORIGIN`, `CONTROL_MCP_BRIDGE_TOKEN`, `PROXY_STATUS_URL`, `PROXY_STATUS_TOKEN`, `NEXT_PUBLIC_CONTROL_API_URL`, `NEXT_PUBLIC_CONTROL_GATEWAY_URL`, `NEXT_PUBLIC_CONTROL_MCP_URL` | Vercel project settings; names from `control/**` and `control/README.md`                                   | Platform/release + Product/maintainer | `vercel env ls hub-control` (names only; never print values)                                  | Export names and targets, then delete each at revoke                                                                                                       | P3 -> P5 | `vercel env ls` output (names only)                      | Recreate from the secret store before the project is deleted         |
| E-02 | Worker secret `CONTROL_STATE_SECRET` on `hub-control-state` (same value as Vercel)                                                                                                                                                                                                                                                                                                                                                                                           | Cloudflare Worker `hub-control-state`                                                                      | Platform/release                      | `wrangler secret list --name hub-control-state`                                               | Delete at revoke after the Worker is disabled                                                                                                              | P3       | Secret names list                                        | Recreate from the secret store                                       |
| E-03 | MCP Worker secrets and vars: `ACCESS_CLIENT_SECRET`, `CONTROL_MCP_BRIDGE_TOKEN`, `ACCESS_CLIENT_ID`, `ACCESS_AUTHORIZATION_URL`, `ACCESS_TOKEN_URL`, `ACCESS_USERINFO_URL`, `PUBLIC_URL`, `CONTROL_API_URL`, `VERCEL_AUTOMATION_BYPASS_SECRET`                                                                                                                                                                                                                               | `control/mcp/wrangler.jsonc`; Worker settings                                                              | Platform/release                      | `wrangler secret list --name control-center-mcp`; deployment config                           | Delete at revoke; delete the Worker at delete                                                                                                              | P3 -> P5 | Secret and var names list                                | Recreate from the secret store; the Access client secret is reissued |
| E-04 | Credentials document and the provider credential fields it holds (examples: `cloudflareApiToken`, `cloudflareEmailEndpoint`, `cloudflareFrom`, `cloudflareTo`, `oracleOcid`, `oracleUserOcid`, `oracleFingerprint`, `oraclePrivateKey`, `oracleRegion`, `oracleOnsTopicId`, `oracleVaultManagementEndpoint`, `oracleVaultId`, `oracleVaultKeyId`, `oracleVaultSecretId`) plus `CONTROL_MASTER_KEY` / `CONTROL_STATE_ENCRYPTION_KEY`                                          | `/etc/control/credentials.json` on a host; encrypted rows in D1 on Vercel; `control/api/src/credentials/*` | API/data + Product/maintainer         | File exists (if any); D1 credential row count; `GET /whoami` names only                       | Export the field inventory, confirm every entry is reconnect or reissue only, revoke Provider-native tokens first, then destroy the file and D1 ciphertext | P3 -> P5 | Field inventory, D1 counts, Provider revocation evidence | The encrypted backup in OCI Vault survives until retention ends      |
| E-05 | OCI Vault secret `control-credentials` (Control credential backup; default name) in vault `xiro-vault-free`                                                                                                                                                                                                                                                                                                                                                                  | `control/README.md` backup/restore; `infra/oracle-cloud/services/security.tf`                              | Product/maintainer                    | `oci vault secret list --compartment-id <compartment-ocid> --all`; name and last version date | Archive the metadata, then schedule deletion after retention. Do not delete the shared vault or key                                                        | P4 -> P5 | Secret OCID, version count, deletion schedule receipt    | Restore an earlier secret version inside the deletion window         |
| E-06 | MySQL admin password (`mysql_admin_password`) and Control MySQL users                                                                                                                                                                                                                                                                                                                                                                                                        | `infra/oracle-cloud/services/variables.tf`; secret store; clients                                          | Platform/release + Product/maintainer | Active MySQL users; Terraform variables are never in the repo                                 | If the DB system stays: rotate the admin password and drop Control users. If it goes: no rotation, record the removal                                      | P3       | User list before/after (names only)                      | Forward-fix; a rotated password is not restored                      |
| E-07 | OCI API signing credentials (`~/.oci/config`, API key), tenancy credentials and Terraform state credentials                                                                                                                                                                                                                                                                                                                                                                  | Maintainer machines; `infra/oracle-cloud/README.md`                                                        | Platform/release                      | Needed by every OCI command                                                                   | **stays**: Hub keeps its tenancy access                                                                                                                    | stays    | n/a                                                      | n/a                                                                  |
| E-08 | GitHub Actions `TURBO_TEAM` (variable) and `TURBO_TOKEN` (secret)                                                                                                                                                                                                                                                                                                                                                                                                            | Hub repository settings                                                                                    | Platform/release                      | `gh variable list`, `gh secret list`; used by all Hub turbo jobs                              | **stays**: do not delete while any Hub turbo job runs                                                                                                      | stays    | n/a                                                      | n/a                                                                  |

### 3.7 Cloudflare and D1 state (F)

| ID   | Resource                                                                                   | Where it lives                                                                                                                                       | Owner                                 | In-use check                                                                                      | Shutdown action                                                                         | Order    | Evidence                                                               | Rollback                                                 |
| ---- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| F-01 | Worker `hub-control-state` and its cron `*/10 * * * *`                                     | `control/state/index.mjs`, `control/state/wrangler.json`                                                                                             | API/data + Platform/release           | `wrangler deployments list --name hub-control-state`; Worker analytics; cron invocation logs      | Remove the cron trigger at freeze; delete the Worker after the final D1 export          | P1 -> P5 | Worker config export, cron log, request count                          | Redeploy the Worker from the archive                     |
| F-02 | D1 database `hub-control-state` (migrations `0001_state` to `0007_collector_runs`)         | `control/state/migrations/*.sql`; `control/state/wrangler.json` (account and database IDs are in that file at baseline and never in this repo)       | API/data                              | `wrangler d1 migrations list hub-control-state --remote`; per-table row counts and max timestamps | Export at archive, verify the restore, then delete                                      | P4 -> P5 | Dump, schema, migration list, row counts, checksums, restore test      | Restore the dump into a new D1 (new ID) inside retention |
| F-03 | Worker `control-center-mcp`                                                                | `control/mcp/wrangler.jsonc`                                                                                                                         | API/data + Platform/release           | `wrangler deployments list --name control-center-mcp`; Worker analytics                           | Delete after grants are revoked and KV is exported                                      | P5       | Worker config export                                                   | Redeploy from the archive                                |
| F-04 | KV namespace bound as `OAUTH_KV`                                                           | `control/mcp/wrangler.jsonc` (binding only; the ID is in the Cloudflare account)                                                                     | Platform/release                      | `wrangler kv namespace list`; key list                                                            | Export key names and metadata, delete the namespace                                     | P4 -> P5 | Key inventory                                                          | Clients re-register                                      |
| F-05 | Cloudflare Email Worker used by the notification adapter (name not recorded in Hub source) | Discovered from the `cloudflareEmailEndpoint` credential (maintainer-held) and the Cloudflare Worker list; `control/README.md` notification adapters | Product/maintainer + Platform/release | Worker analytics; last email send; confirm whether Hub uses it outside Control                    | If Control-only: delete after revoke. If shared: keep and remove the Control credential | P3 -> P5 | Worker name (redacted if needed), send log summary, ownership decision | Redeploy the Worker from the Cloudflare version history  |

### 3.8 Oracle Cloud infrastructure: MySQL, tunnel, proxy (G)

| ID   | Resource                                                                            | Where it lives                                                                                                    | Owner                                 | In-use check                                                                                                  | Shutdown action                                                                                                                                                                           | Order                              | Evidence                                                          | Rollback                                                               |
| ---- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| G-01 | `control-proxy.service` (TCP relay 3307, status 3308) on the A1 host                | `control/proxy/README.md`; host `hub-host`; `/etc/systemd/system/control-proxy.service`, `/etc/control/proxy.env` | Platform/release                      | `systemctl status control-proxy`; `ss -tn '( sport = :3307 )'`; `curl -sS http://127.0.0.1:3308/proxy/status` | Stop and disable after zero connections for the observation window; archive the unit and env names; remove the files                                                                      | P1 -> P5                           | Unit file, env var names, connection counters                     | Re-enable the unit and restore the env file                            |
| G-02 | Cloudflare Tunnel `control-proxy` and the `cloudflared-control-proxy` deployment    | `infra/ARCHITECTURE.md`; tunnel config on `hub-host`                                                              | Platform/release                      | Tunnel dashboard connections; proxy status through the tunnel                                                 | Remove the DNS route, stop the deployment, delete the tunnel                                                                                                                              | P5                                 | Tunnel config export, connection log                              | Recreate the tunnel and route                                          |
| G-03 | MySQL HeatWave DB system `xiro-mysql-free` (the proxy data plane)                   | `infra/oracle-cloud/services/mysql.tf`                                                                            | Platform/release + Product/maintainer | Active sessions; `terraform state list` filtered to mysql; other Tailscale clients                            | Decide with the tenancy owner: keep the Always Free DB system and delete only Control's proxy/users, or decommission if no other consumer. Never destroy it from Control's shutdown alone | P3 decision -> P5                  | Processlist, user list, Terraform state addresses, owner decision | Restore from the OCI backup if the tenancy owner removes it by mistake |
| G-04 | ONS notification topic `guard` and its email subscription (Control publishes to it) | `infra/oracle-cloud/platform/budget.tf`                                                                           | Platform/release                      | `oci ons topic list`; topic OCID matches the stored `oracleOnsTopicId`                                        | **stays**: the topic also serves the Hub budget guard. Only Control's credential and publisher go away                                                                                    | P3 for the credential; topic stays | Topic OCID (identifier), subscription list                        | Re-add the Control credential if a notification is needed              |
| G-05 | OCI Vault `xiro-vault-free`, its AES-256 key and the test secret                    | `infra/oracle-cloud/services/security.tf`                                                                         | Platform/release                      | `oci kms vault list`; secret list                                                                             | **stays**: shared Hub Vault. Only the Control backup secret is deleted (E-05)                                                                                                             | stays                              | Vault OCID, key list                                              | n/a                                                                    |
| G-06 | Terraform state for the OCI modules (`xiro-tfstate` object storage bucket)          | `infra/oracle-cloud/README.md` (backend config is outside the repo)                                               | Platform/release                      | Terraform state list                                                                                          | **stays**: shared with all Hub OCI infrastructure                                                                                                                                         | stays                              | n/a                                                               | n/a                                                                    |
| G-07 | A1 compute host, block volume and Tailscale access                                  | `infra/oracle-cloud/platform/`, `infra/oracle-cloud/center/`                                                      | Platform/release                      | Host inventory                                                                                                | **stays**: Hub monitoring, runner and services use it                                                                                                                                     | stays                              | n/a                                                               | n/a                                                                    |
| G-08 | Self-hosted GitHub runner (label `hub-ci`) on the A1 host                           | `.github/workflows/ci.yml`; `infra/oracle-cloud/scripts/register-runner.sh`                                       | Platform/release                      | Runner list in Hub repository settings                                                                        | **stays**: every Hub CI job uses it                                                                                                                                                       | stays                              | n/a                                                               | n/a                                                                    |

### 3.9 Repository references (H)

| ID   | Resource                                                                                                                                                                                                                           | Where it lives                                                      | Owner            | In-use check                                                                | Shutdown action                                                                                                                                                        | Order        | Evidence                                      | Rollback                 |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------- | ------------------------ |
| H-01 | Workspace entry `control/*` and the `@hub/control-*` packages in the lockfile                                                                                                                                                      | Root `package.json` workspaces; `bun.lock`                          | Platform/release | `git -C /home/xiro/workspace/hub grep -n '@hub/control'`; `bun pm ls --all` | Remove the workspace entry in the final Hub cleanup PR and regenerate the lockfile; never hand-edit `bun.lock`                                                         | P5           | `bun install` diff, package list before/after | Revert the Hub PR        |
| H-02 | Root scripts `check:access-flows` and the Control line in `test:experimental`                                                                                                                                                      | Root `package.json`                                                 | Platform/release | Run both scripts; grep the package file                                     | Remove after the workflows stop calling them                                                                                                                           | P5           | Script list before/after                      | Revert the Hub PR        |
| H-03 | Root task graph entries for Control                                                                                                                                                                                                | `turbo.json`; `control/*/turbo.json`                                | Platform/release | `bunx turbo run build --dry=json`                                           | Remove with the workspace entries                                                                                                                                      | P5           | Dry-run before/after                          | Revert the Hub PR        |
| H-04 | `.gitignore` entries `control/ui/test-results/`, `control/ui/playwright-report/`                                                                                                                                                   | Root `.gitignore` lines 27-28                                       | Platform/release | `git check-ignore`                                                          | Remove in the cleanup PR                                                                                                                                               | P5           | Diff                                          | Revert                   |
| H-05 | Root `vercel.json`, `api/control.mjs` and `control/deploy/*` (build, ignore, stage, vercel-build, bunfig, control entry)                                                                                                           | Hub root and `control/deploy/`                                      | Platform/release | Used by the Vercel project only                                             | Delete after the Vercel project is deleted                                                                                                                             | P5           | File list, last deployment log                | Restore from Hub history |
| H-06 | `packages/control-contracts` workspace package                                                                                                                                                                                     | `packages/control-contracts/`                                       | API/data         | `git grep '@hub/control-contracts'` outside `control/`                      | Delete after no Hub package imports it                                                                                                                                 | P5           | Import list = empty, PR                       | Revert the Hub PR        |
| H-07 | Documentation references: `docs/adr/0007-control-center.md`, `0008`, `0010`, `0015`, `0016`, `0018` (and the other Control ADRs 0009, 0011-0014, 0017), `GLOSSARY.md` Control entries, `docs/specs/provider-first-saas-rewrite.md` | Hub `docs/`, `GLOSSARY.md`                                          | Docs             | `git grep -n -i control -- docs GLOSSARY.md README.md`                      | Keep the ADRs and the source plan as history; add a superseded banner that links to `<ostia-docs-url>` in a Hub docs PR; trim the glossary only if the Hub owner wants | P5 (docs PR) | Diff, link check                              | Revert                   |
| H-08 | Cross-links from `control/docs/**` to Hub ADRs and infra docs                                                                                                                                                                      | `control/docs/`, `control/mcp/README.md`, `control/proxy/README.md` | Docs             | Link checker on the archived tree                                           | They disappear with the `control/` tree; the Ostia copies point at Ostia docs                                                                                          | P5           | Link-check report                             | n/a                      |
| H-09 | Infrastructure documentation references to Control (`infra/ARCHITECTURE.md` control-proxy and tunnel entries)                                                                                                                      | `infra/ARCHITECTURE.md`, `infra/oracle-cloud/*`                     | Platform/release | `grep -n -i control` on the infra docs                                      | Update the diagrams after the proxy and tunnel are gone                                                                                                                | P5           | Diff                                          | Revert                   |
| H-10 | Shared root lint, format and hook baseline (`.oxlintrc.json`, `.oxfmtrc.json`, `.husky/pre-commit`)                                                                                                                                | Hub root                                                            | Platform/release | Used by every workspace                                                     | **stays**: Hub keeps its own baseline                                                                                                                                  | stays        | n/a                                           | n/a                      |
| H-11 | `@hub/tsconfig` (specifically `node.json`)                                                                                                                                                                                         | `packages/tsconfig/`                                                | Platform/release | Imported by Control packages at baseline                                    | **stays**: Hub keeps the package for its other workspaces                                                                                                              | stays        | n/a                                           | n/a                      |

### 3.10 Row counts

| Domain                                      | Rows   | Shutdown rows | Stays rows |
| ------------------------------------------- | ------ | ------------- | ---------- |
| A External routes, DNS and domains          | 6      | 5             | 1          |
| B Vercel project and deployments            | 7      | 7             | 0          |
| C GitHub Actions workflows and schedules    | 4      | 3             | 1          |
| D OAuth clients and redirect URIs           | 6      | 6             | 0          |
| E Secrets and keys (names only)             | 8      | 6             | 2          |
| F Cloudflare and D1 state                   | 5      | 5             | 0          |
| G Oracle Cloud infra (MySQL, tunnel, proxy) | 8      | 3             | 5          |
| H Repository references                     | 11     | 9             | 2          |
| **Total**                                   | **55** | **44**        | **11**     |

## 4. Phases

### 4.1 Order at a glance

| Phase       | Goal                                               | Reversible?                           | Exit criterion                                |
| ----------- | -------------------------------------------------- | ------------------------------------- | --------------------------------------------- |
| P1 Freeze   | Stop writes and deploys, snapshot                  | Yes                                   | 24 hours with zero writes, snapshots verified |
| P2 Redirect | Move the domain to the kept redirect               | Yes                                   | `curl -I` shows the redirect, no API hit      |
| P3 Revoke   | Kill credentials, grants and tokens                | Partly; native tokens are forward-fix | Every old credential fails, evidence recorded |
| P4 Archive  | Export and verify what is needed for audit/restore | Yes (additive)                        | Restore test passes, manifest checksummed     |
| P5 Delete   | Remove resources and repository references         | No                                    | Final sweep is clean, redirect still answers  |

### 4.2 P1 - Freeze

Entry: gate DG-01 to DG-12 pass.

Steps, in order:

1. Record the final Hub SHA, the final Control production deployment ID and
   SHA, and the UTC freeze time in the private record.
2. Disconnect the Vercel Git integration (or make the Ignored Build Step skip
   every build). Do not delete the project; the production deployment keeps
   serving until the redirect is live.
3. Remove the Vercel crons (B-03, B-04) and the state Worker cron trigger
   (F-01). Disable `control-quota-review.yml` (C-03).
4. Disable the Access OIDC application for new sign-ins (D-01), keeping the
   existing grants readable for export.
5. Confirm no new MCP grants or gateway keys in 24 hours; revoke any that
   appear.
6. Confirm zero proxy connections over the observation period, then stop and
   disable `control-proxy.service` (G-01).
7. Snapshot before changes: D1 export, KV key list, Vercel env names, Worker
   configs, Access app config, tunnel config, proxy unit and env names, MySQL
   processlist and user list.
8. Start the 24-hour no-write clock.

What breaks: scheduled credential and quota sampling, MCP sign-in, proxy
clients, Vercel auto-deploys. Expected and accepted after the gate.

How to detect it: the cron log entries stop; Worker request counts drop to the
recorded probes; the proxy shows no established clients; an MCP client gets an
auth error instead of a tool result; Vercel shows no deployment after the
freeze time.

### 4.3 P2 - Redirect

Entry: P1 exit, redirect target approved (DG-11).

Steps:

1. Create the redirect for `<control-domain>` to `<ostia-docs-url>`. Preferred:
   one Cloudflare Redirect Rule (or a static Worker) that does not depend on
   the Vercel project. Alternative when the zone is not on Cloudflare: keep a
   minimal Vercel deployment whose only job is the 301, which means the Vercel
   project cannot be deleted; record that trade-off in the gate record.
2. Verify `curl -sI 'https://<control-domain>/'` returns 301/308 with the
   Location header, and that `/api/health` also redirects instead of reaching
   the old API.
3. Remove the custom domain from the Vercel project (A-01) only after the
   redirect answers. Leave the project's generated URL intact until deletion.
4. Check the redirect from a private browser (no Vercel session) and from a
   client that does not follow redirects.

What breaks: browser deep links to dashboard pages and API clients that do not
follow redirects. Any remaining API caller now sees the redirect.

How to detect it: Vercel function invocations fall to zero; the redirect logs
show the old paths; users report a stale link.

### 4.4 P3 - Revoke

Entry: P2 exit, pre-revocation exports taken (grants, key metadata, env names,
KV key names).

Order matters; do not revoke a credential before its consumer list is exported.

1. Revoke every MCP grant in the dashboard (D-02) and confirm the Worker
   rejects an old token.
2. Delete the Access OIDC client secret and app (D-01), the Vercel automation
   bypass (B-06), `CRON_SECRET`, `PROXY_STATUS_TOKEN`, the Worker secrets
   (E-01 to E-03) and `CONTROL_STATE_SECRET` on both sides.
3. Verify the gateway keys: active count in D1 is zero and the R2 tokens are
   revoked with Provider evidence (D-04).
4. Revoke native Provider tokens through each issuer; record the issuer and
   time. This is the point of no return for those tokens.
5. Drop Control MySQL users or rotate the admin password if the DB system
   stays (E-06).
6. Schedule deletion of the OCI Vault backup secret after retention (E-05).
7. Remove the Control MCP server entry from operator client configs (D-05).

What breaks: any client still holding a Control credential. That is the point;
a forgotten client must fail loudly now, not silently later.

How to detect it: 401/403 spikes in Hub logs, Provider audit logs show no
Control calls, a client reports a failed tool call, the MCP Access list is
empty.

### 4.5 P4 - Archive

Entry: P3 exports exist (the P1 snapshots hold the pre-revocation state).

Export and verify:

- D1: schema, logical dump, migration list, per-table counts and checksums;
  restore into a scratch database and compare counts.
- KV: namespace key names and metadata. Token values are not archived unless
  the product owner requires it; then they go encrypted into the secret store,
  never into a file in this repository.
- Vercel: project settings, deployment list, the final production deployment
  ID and SHA, env var names and targets.
- Workers: config exports for `hub-control-state` and `control-center-mcp`.
- Access: OIDC app config (redirect URI, policy names, client ID).
- Proxy and tunnel: unit file, env names, tunnel config.
- Grants and keys: the MCP grant list, access key metadata and the Wave 9
  ledger roll-up.
- Observation: the seven daily records and the log exports from DG-07 and DG-08.
- MySQL: the user list and processlist; a logical dump only if the maintainer
  confirms Control-owned schemas.

The archive manifest records file name, sha256, bytes, created at, owner, TTL
and storage location. Store it in the secret-managed bucket, not in the public
repository. Proposed retention: 90 days after the last beta tester leaves;
Product/maintainer confirms (DG-12).

What breaks: nothing. This phase is additive.

How to detect it: a failed restore test, a checksum mismatch, or a missing
export blocks P5.

### 4.6 P5 - Delete

Entry: P4 exit, archive verified and the redirect live.

Ordered deletion:

1. Vercel project and its deployments (B-01, B-02), after the domain moved.
2. MCP Worker (F-03), then the KV namespace (F-04).
3. State Worker cron, Worker (F-01), then the D1 database (F-02).
4. Access OIDC app, if not deleted in P3 (D-01).
5. DNS records except the redirect (A-01, A-05).
6. `control-proxy.service` files, tunnel route and `cloudflared-control-proxy`
   (G-01, G-02).
7. MySQL: hand back to the tenancy owner or decommission per the recorded
   decision (G-03).
8. Let the OCI Vault secret deletion complete (E-05).
9. GitHub: delete `control-quota-review.yml` (C-03), remove the Control steps
   from `ci.yml` and `testing-experimental.yml` (C-01, C-02), then the cleanup
   PR: remove `control/*` from workspaces, delete `packages/control-contracts`
   when no importer remains, regenerate `bun.lock`, remove the root scripts,
   `vercel.json`, `api/control.mjs`, `control/deploy/*`, the `.gitignore`
   entries, and update the docs and infra diagrams (H-01 to H-09).
10. The final Hub cleanup PR deletes the `control/` tree after every reference
    is gone. It is separate, as the source plan says.

What breaks: old bookmarks (they hit the redirect), git links to `control/`
paths (history keeps them), docs cross-links (the banner handles the ADRs), and
any process still reading the Hub workspaces.

How to detect it: `wrangler` lists no Control Worker, D1 or KV; `vercel` lists
no project; `dig` returns only the redirect target; `gh workflow list` has no
quota review; `git grep '@hub/control'` outside history is empty; Hub CI is
green; `curl -I` still redirects.

## 5. Keep one redirect from Hub

Exactly one Hub link survives: a permanent redirect on `<control-domain>` to
`<ostia-docs-url>` (A-06). The source plan requires "one redirect link from
Hub to where the product documentation lives".

Requirements:

- It must not depend on the deleted Vercel project, a Worker that is being
  deleted, or any Control credential. A zone-level redirect rule or a
  standalone static host satisfies this; a Vercel redirect deployment does
  not unless the project is kept.
- It redirects `/` and every old dashboard path to the docs root. It must not
  proxy or expose any API path.
- It has a host and an owner: it answers on `<control-domain>` and
  Product/maintainer owns it (A-06), with a review date (annual) and a
  rollback (remove the rule). DG-11 records where the rule is served.
- It is verified from a private browser: `curl -sI 'https://<control-domain>/'`.

Evidence: the curl headers, the rule export and the owner in the gate record.
Nothing else from Hub is kept as a live endpoint.

## 6. Rollback per phase

The governing rule from the Wave 9 runbook: before a new write, rollback means
pointing clients back at Hub and returning scheduler ownership; after a new
write or key, reconcile first, otherwise forward-fix. During Wave 10 the
cutover is already signed off, so rollback means restoring the Hub side from
the archive, not re-running the cutover.

| Phase       | Reversible? | How to roll back                                                                                                                                  | What cannot be undone                                                                 | Owner                                 |
| ----------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------- |
| P1 Freeze   | Yes         | Reconnect Git, promote the last production deployment, re-add crons, restart the proxy                                                            | Nothing                                                                               | Platform/release                      |
| P2 Redirect | Yes         | Remove the redirect rule, re-add the domain to the project, promote the deployment                                                                | Nothing; a short redirect window is harmless                                          | Platform/release                      |
| P3 Revoke   | Partly      | Recreate Vercel and Worker secrets from the secret store; re-consent OAuth grants; reissue gateway keys                                           | Revoked native Provider tokens (R2 and others) are forward-fix only, per Wave 9 W7    | Product/maintainer + API/data         |
| P4 Archive  | Yes         | Re-export while the source still exists; an archive does not change production                                                                    | Nothing if it is verified before P5                                                   | API/data                              |
| P5 Delete   | No          | Restore the D1 dump and config into new resources with new IDs; redeploy the archived SHA; restore DNS. This is incident recovery, not a rollback | Vercel project identity, Worker and D1 IDs, OAuth client registration, revoked tokens | Platform/release + Product/maintainer |

Abort points:

- Abort before P3 on any failed observation check, failed archive test, or
  missing owner. The cost is a stale deployment.
- After P3, only forward-fix or incident recovery. The decision owner is the
  product owner.

## 7. Operator checklist (one day)

Fill every placeholder from the secret store or the private record, never
from this repository. Every command is read-only until the step says
otherwise. Record timestamps and command output in the private record.

Every delete step is guarded: list the resource first, confirm its exact name
or ID against the P1 snapshot, record both next to the archive row, and keep
the tool's interactive confirmation (never pipe `yes` into a delete). Run a
`--dry-run` first where the tool has one. The MySQL user changes and the Vault
deletion also need the tenancy owner's recorded approval.

### Before the day

- [ ] Gate DG-01 to DG-12 all pass, with links in the gate record.
- [ ] The seven daily observation records are complete.
- [ ] The archive bucket, TTL and owner are confirmed.
- [ ] Maintainer access to Hub, Vercel, Cloudflare, OCI and the secret store is available.
- [ ] The redirect target `<ostia-docs-url>` is live.
- [ ] On-call is informed; no deployment is planned in Ostia that day.

### Morning (freeze, about 2 hours)

- [ ] Record the final Hub SHA: `git -C '/home/xiro/workspace/hub' rev-parse HEAD`.
- [ ] Record the production deployment: `vercel ls hub-control`.
- [ ] List env names: `vercel env ls hub-control`.
- [ ] Disconnect the Vercel Git integration in the project settings (or set the Ignored Build Step to skip).
- [ ] Remove the Vercel crons (B-03, B-04) and redeploy or edit the project settings.
- [ ] Remove the state Worker cron trigger and deploy the trigger-less config.
- [ ] Disable the quota review: `gh workflow disable control-quota-review.yml --repo xirothedev/hub`.
- [ ] Disable the Access OIDC app for new sign-ins.
- [ ] Check proxy connections: `ss -tn '( sport = :3307 )'`; confirm zero.
- [ ] Stop the proxy: `systemctl stop control-proxy` and `systemctl disable control-proxy`.
- [ ] Snapshot D1, KV, Worker configs, Access config, tunnel config and proxy files.

### Midday (redirect and revoke, about 3 hours)

- [ ] Create the redirect rule for `<control-domain>` to `<ostia-docs-url>`.
- [ ] Verify: `curl -sI 'https://<control-domain>/'`.
- [ ] Remove the domain from the Vercel project.
- [ ] Export the MCP grants from MCP Access, then revoke them all.
- [ ] Delete the MCP Worker secrets: `wrangler secret list --name control-center-mcp` first, record the names, then delete each (`wrangler secret delete --name control-center-mcp '<secret-name>'`).
- [ ] Delete the Vercel bypass, `CRON_SECRET`, `PROXY_STATUS_TOKEN` and the state secret in both stores: `vercel env ls hub-control` and `wrangler secret list` first, record the names, then delete each from its store.
- [ ] Confirm the gateway key count is zero: `wrangler d1 execute hub-control-state --remote --command "SELECT count(*) FROM access_keys WHERE revoked_at IS NULL"` (adjust to the real schema; never paste a secret).
- [ ] Confirm R2 and other native tokens are revoked with Provider evidence.
- [ ] Review the MySQL users first (`SELECT user, host FROM mysql.user;` through `mysql -h 127.0.0.1 -P 3307 -u '<user>' -p`), record the list, then drop only the Control users or rotate the admin password with the tenancy owner's approval.
- [ ] Schedule the Vault secret deletion (OCID and deletion date from the private record): `oci vault secret schedule-secret-deletion --secret-id '<secret-ocid>' --time-of-deletion '<retention-end-date>'` (check the flags with `--help`).
- [ ] Test that an old credential fails (401/403) and record it.

### Afternoon (archive and delete, about 3 hours)

- [ ] D1 dump and restore test: `wrangler d1 export hub-control-state --remote --output '<archive-dir>/d1.sql'`.
- [ ] KV key export: `wrangler kv key list --namespace-id '<oauth-kv-namespace-id>'`.
- [ ] Write the archive manifest (sha256, bytes, owner, TTL).
- [ ] Delete the MCP Worker and KV namespace: confirm the Worker name and KV ID from the P1 snapshot, record them, then delete (the KV delete asks for confirmation).
- [ ] Delete the state Worker and the D1 database only after the verified dump and restore test: confirm the D1 ID from the P1 snapshot, record it, then delete (the D1 delete asks for confirmation).
- [ ] Delete the Access OIDC app: confirm its config export is in the archive, record the app name, then delete.
- [ ] Delete the Vercel project: confirm the redirect answers on `<control-domain>` and the deployment archive row exists, then delete.
- [ ] Remove the tunnel route and the tunnel deployment: export the tunnel config, confirm zero connections, then remove the route and delete the tunnel (the delete asks for confirmation).
- [ ] Delete `control-quota-review.yml` and open the Hub PR removing the Control steps and references (H-01 to H-09).
- [ ] Final sweep (see below).

### Final sweep

- [ ] `wrangler` lists no Control Worker, D1 or KV namespace.
- [ ] `vercel ls hub-control` returns no project.
- [ ] `dig +short '<control-domain>'` and `curl -sI` show only the redirect.
- [ ] `gh workflow list --repo xirothedev/hub` has no Control-only workflow.
- [ ] `git -C '/home/xiro/workspace/hub' grep -n '@hub/control'` shows only the cleanup PR's expected removals.
- [ ] No secret value was printed in a terminal transcript, ticket or PR.
- [ ] The private record has every row's evidence link.
- [ ] The redirect is confirmed one last time.

## 8. What remains in Hub and what moves to Ostia docs

### 8.1 Remains in Hub

| Item                                                                | Where                                           | Why it stays                                          | Ostia successor                                               |
| ------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------- |
| Control git history and tags                                        | Hub repository                                  | Immutable provenance of the product                   | [Wave 1 provenance](../wave1/README.md)                       |
| ADRs 0007-0018                                                      | Hub `docs/adr/`                                 | Architecture history, with a superseded banner        | `docs/adr/` in Ostia (0007-0018 migrated, 0019-0022 authored) |
| Source plan                                                         | Hub `docs/specs/provider-first-saas-rewrite.md` | The decision record for the extraction                | Referenced by `docs/migration/`                               |
| Hub glossary Control entries                                        | Hub `GLOSSARY.md`                               | Hub-wide vocabulary until the owner trims it          | Ostia `GLOSSARY.md` and `docs/hub-control/GLOSSARY.md`        |
| Infrastructure docs                                                 | `infra/ARCHITECTURE.md`, `infra/oracle-cloud/*` | Hub's own infrastructure map, updated to drop Control | `docs/architecture/` in Ostia                                 |
| The one redirect                                                    | `<control-domain>`                              | Product link for old users                            | None; it points at Ostia docs                                 |
| Shared OCI tenancy, host, runner, ONS topic, Vault, Terraform state | Hub infrastructure                              | Hub uses them after Control                           | None; Ostia has its own substrate                             |
| `TURBO_TEAM` / `TURBO_TOKEN`                                        | Hub repository settings                         | Every Hub turbo job uses them                         | None                                                          |
| Root lint, format and hooks, `@hub/tsconfig`                        | Hub root, `packages/tsconfig`                   | Shared with all Hub workspaces                        | Ostia has its own baseline                                    |
| Base Cloudflare tunnel and zone                                     | `infra/homelab/cloudflared`                     | Other Hub services use them                           | Ostia has its own ingress                                     |

### 8.2 Moves to Ostia docs

| Hub source                                         | Ostia destination                                            | Status                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `control/README.md`                                | `docs/hub-control/README.md` and the product onboarding docs | Preserved; rewrite as Ostia onboarding                                     |
| `control/docs/architecture.md`                     | `docs/architecture/runtime.md`                               | Preserved at `docs/hub-control/architecture.md`; needs the runtime rewrite |
| `control/docs/flow-implementation-guide.md`        | `docs/architecture/flows.md`                                 | Preserved; link the catalog and runbook                                    |
| `control/docs/analytics-center.md`                 | `docs/architecture/analytics.md`                             | Preserved                                                                  |
| `control/docs/production-readiness.md`             | `docs/runbooks/release-readiness.md`                         | Preserved; needs the Ostia runbook                                         |
| `control/docs/quota-policy-review.md`              | `docs/runbooks/quota-policy-review.md`                       | Preserved; Ostia needs its own workflow                                    |
| `control/docs/crossplane-evaluation.md`            | `docs/archive/research/`                                     | Not ported; archive disposition                                            |
| `control/docs/access-flows/{catalog,policies}`     | `config/access-flows/`                                       | Already in this repository                                                 |
| `control/docs/qa/**`                               | `docs/qa/archive/hub/`                                       | Not ported; QA archive disposition                                         |
| `control/mcp/README.md`, `control/proxy/README.md` | `apps/mcp`, `apps/proxy` docs and runbooks                   | Not fully ported; Ostia runbooks exist for the proxy                       |
| Control glossary                                   | `docs/hub-control/GLOSSARY.md`                               | Preserved                                                                  |
| ADRs 0007-0018                                     | `docs/adr/0007-0018`                                         | Preserved with provenance                                                  |
| Wave 9 cutover artifacts                           | `docs/runbooks/cutover.md`, `docs/migration/wave9/`          | In this repository                                                         |
| This shutdown plan                                 | `docs/migration/wave10/legacy-shutdown-plan.md`              | This document                                                              |

## 9. Coverage of the Wave 0 baselines

### 9.1 Wave 0.1 manifest (`control/`, 659 paths)

The manifest is path-level. Every path is either source that disappears with
the `control/` tree (its runtime resource is mapped below) or a file that
defines one of the inventoried resources. No path is unaccounted: the section
counts below sum to 659.

| Manifest section     | Paths   | Shutdown relevance                    | Inventory rows                 |
| -------------------- | ------- | ------------------------------------- | ------------------------------ |
| Control root         | 2       | Docs only                             | H-07                           |
| API tooling          | 6       | Build config for the Vercel function  | H-01, B-05                     |
| API access-keys      | 8       | Gateway keys and native R2 tokens     | D-04                           |
| API app              | 10      | Vercel function and hosted state      | B-05, F-01, F-02               |
| API capabilities     | 100     | Provider credential fields            | E-04                           |
| API credentials      | 18      | Credentials document and ciphertext   | E-04                           |
| API flows            | 6       | MCP grants and Flow runs in D1        | D-02, F-02                     |
| API health           | 3       | `/api/health`                         | B-05                           |
| API mcp-access       | 2       | MCP grants                            | D-02                           |
| API network          | 3       | `CONTROL_NETWORK`                     | E-01                           |
| API notifications    | 9       | Cloudflare Email Worker, ONS topic    | F-05, G-04                     |
| API operations       | 8       | Vercel samplers and D1 records        | B-03, B-04, F-02               |
| API providers        | 12      | Provider credential fields            | E-04                           |
| API proxy            | 3       | Proxy status                          | G-01                           |
| API quotas           | 23      | D1 quota tables, samplers             | F-02, B-03                     |
| API routing          | 8       | D1 pins and decisions                 | F-02                           |
| API settings         | 12      | Credentials and D1 settings           | E-04, F-02                     |
| API shared           | 2       | Source only                           | none (archived in Hub history) |
| API tests            | 42      | CI                                    | C-01, C-02                     |
| Deploy               | 7       | Vercel project and manual deploy path | B-01 to B-05, H-05             |
| Docs runtime policy  | 4       | Policy files, already moved           | `config/access-flows` in Ostia |
| Docs architecture    | 6       | Documentation                         | H-07, H-08                     |
| Docs QA evidence     | 39      | Archive only                          | none (QA archive disposition)  |
| MCP                  | 17      | MCP Worker, KV, OAuth, CI             | F-03, F-04, D-01, D-02, C-01   |
| Proxy                | 12      | Proxy service and tunnel              | G-01, G-02                     |
| Scripts              | 2       | Quota review and access-flow check    | C-03, C-01                     |
| State                | 10      | State Worker and D1                   | F-01, F-02                     |
| UI tooling and docs  | 12      | Vercel build                          | B-01, B-05                     |
| UI property tests    | 2       | Vercel CI                             | B-07                           |
| UI e2e               | 10      | Vercel CI                             | B-07                           |
| UI public assets     | 25      | Static export                         | B-01                           |
| UI routes            | 28      | Static export                         | B-01                           |
| UI foundation        | 37      | Source only                           | none (Hub history)             |
| UI shared components | 24      | Source only                           | none (Hub history)             |
| UI shell and layout  | 13      | Source only                           | none (Hub history)             |
| UI UI kit            | 30      | Source only                           | none (Hub history)             |
| UI features          | 104     | Source only                           | none (Hub history)             |
| **Total**            | **659** |                                       |                                |

### 9.2 Wave 0.3 external baseline (42 items)

Every item from the external baseline is listed with what happens to it at
shutdown. `stays` means Hub keeps it.

| Baseline item                                     | Shutdown disposition                                                      | Inventory rows   |
| ------------------------------------------------- | ------------------------------------------------------------------------- | ---------------- |
| `packages/control-contracts/src/index.ts`         | Delete with the workspace package                                         | H-06             |
| `packages/control-contracts/package.json`         | Delete with the workspace package                                         | H-06             |
| `packages/control-contracts/tsconfig.json`        | Delete with the workspace package                                         | H-06             |
| `packages/control-contracts/turbo.json`           | Delete with the workspace package                                         | H-06             |
| `packages/tsconfig/node.json`                     | stays                                                                     | H-11             |
| `packages/tsconfig/package.json`                  | stays                                                                     | H-11             |
| `packages/tsconfig/vite.json`                     | stays                                                                     | H-11             |
| `packages/tsconfig/worker.json`                   | stays                                                                     | H-11             |
| `bun.lock`                                        | Regenerate after the workspace entry is removed                           | H-01             |
| Root `package.json`                               | Remove the Control workspace, scripts and dependencies                    | H-01, H-02       |
| `turbo.json`                                      | Remove the Control tasks                                                  | H-03             |
| `.oxlintrc.json`                                  | stays                                                                     | H-10             |
| `.oxfmtrc.json`                                   | stays                                                                     | H-10             |
| `.husky/pre-commit`                               | stays                                                                     | H-10             |
| `.gitignore`                                      | Remove the two Control entries                                            | H-04             |
| `api/control.mjs`                                 | Delete after the Vercel project                                           | H-05             |
| `vercel.json`                                     | Delete after the Vercel project                                           | B-01, H-05       |
| `.github/workflows/ci.yml`                        | Remove the Control steps                                                  | C-01             |
| `.github/workflows/control-quota-review.yml`      | Delete the workflow                                                       | C-03             |
| `.github/workflows/testing-experimental.yml`      | Remove the Control path and step                                          | C-02             |
| `.github/workflows/actions.lock`                  | stays                                                                     | C-04             |
| `infra/ARCHITECTURE.md`                           | Update the diagrams                                                       | H-09             |
| `infra/oracle-cloud/README.md`                    | Reference only; update if Control is removed from the tenancy             | G-03, H-09       |
| `infra/oracle-cloud/ARCHITECTURE.md`              | Update the diagrams                                                       | H-09             |
| `infra/oracle-cloud/platform/` (15 paths)         | stays; the ONS topic remains Hub infrastructure                           | G-04, G-07       |
| `infra/oracle-cloud/platform/.terraform.lock.hcl` | stays                                                                     | G-06             |
| `infra/oracle-cloud/services/` (19 paths)         | MySQL decision, Vault secret deletion, no destruction of shared resources | G-03, G-05, E-05 |
| `infra/oracle-cloud/services/.terraform.lock.hcl` | stays                                                                     | G-06             |
| `infra/oracle-cloud/center/` (78 paths)           | stays; the host is shared                                                 | G-07             |
| `infra/oracle-cloud/scripts/` (6 paths)           | stays; runner and host scripts are shared                                 | G-08             |
| `infra/homelab/cloudflared/` (5 paths)            | stays; base ingress for other services                                    | Section 8.1      |
| `infra/homelab/stacks/cloudflared/compose.yaml`   | stays                                                                     | Section 8.1      |
| `adapters/opencode/`                              | stays; generic Hub agent tooling                                          | Section 1        |
| `adapters/claude-code/`                           | stays                                                                     | Section 1        |
| `adapters/pi/`                                    | stays                                                                     | Section 1        |
| `adapters/codex/`                                 | stays                                                                     | Section 1        |
| `adapters/antigravity/`                           | stays                                                                     | Section 1        |
| `scripts/install-agent-powers.mjs`                | stays                                                                     | Section 1        |
| `scripts/build-agent-powers.mjs`                  | stays                                                                     | Section 1        |
| `scripts/validate-agent-powers.mjs`               | stays                                                                     | Section 1        |
| `scripts/update-kiro-powers.mjs`                  | stays                                                                     | Section 1        |
| `scripts/setup-opencode-rules-plugin.sh`          | stays                                                                     | Section 1        |

Items from the external baseline's "Not in the repository" table:

| Item                                                                                                                      | Shutdown disposition                                                   | Inventory rows                     |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------- |
| Vercel project `hub-control`, custom domain and project secrets                                                           | Delete the project and domain; keep the redirect                       | A-01, A-06, B-01, E-01             |
| Cloudflare D1 `hub-control-state` and its state Worker                                                                    | Export, verify, delete                                                 | F-01, F-02                         |
| Cloudflare Access OIDC application for remote MCP                                                                         | Delete                                                                 | D-01                               |
| OCI tenancy credentials, Vault secret, MySQL admin password and Terraform state                                           | stays except the Control backup secret; MySQL decision                 | E-05, E-06, E-07, G-03, G-05, G-06 |
| `control-proxy` host and `cloudflared-control-proxy` deployment                                                           | Stop and delete the Control proxy and tunnel; the host stays           | G-01, G-02, G-07                   |
| GitHub Actions secrets/variables (`TURBO_TEAM`, `TURBO_TOKEN`) and deploy credentials (`CRON_SECRET`, Vercel deploy auth) | `TURBO_*` stays; `CRON_SECRET` and the Vercel bypass/token are revoked | E-01, E-08, B-06                   |
| OpenCode MCP client registration for the Control server                                                                   | Remove the client entry                                                | D-05                               |

## 10. Open questions and blockers

1. **Where the kept redirect lives.** If the zone is not on Cloudflare, a
   Vercel redirect deployment keeps the project alive, which contradicts the
   full deletion. Product/maintainer decides (DG-11).
2. **MySQL ownership.** Is the HeatWave database Control-only? The Wave 0.3
   baseline left this open. The tenancy owner decides whether to keep or
   decommission it (G-03).
3. **Vault and ONS sharing.** The topic and vault serve Hub beyond Control.
   This plan keeps them; if the Hub owner disagrees, a separate Hub infra
   change is needed, not part of Control's shutdown.
4. **Cloudflare Email Worker.** Its name and owner are not recorded in Hub
   source. The maintainer has to discover it from the credential before
   deleting it (F-05).
5. **MCP public URL.** `PUBLIC_URL` is deployment configuration, not in the
   repo. The operator reads it from the Worker environment (A-03).
6. **Archive retention.** Proposed 90 days; the product owner confirms the
   number and the owner (DG-12).
7. **Ostia successor for the quota source review.** If Ostia does not run it,
   retiring the weekly Hub workflow is a policy decision, not a shutdown step
   (C-03). Product/maintainer decides.
8. **D1 data beyond migration.** The decision log, quota history and audit
   records may have value beyond the beta; the product owner decides whether
   the archive covers them or only the credential metadata (P4).
9. **Deleting the `control/` tree.** The maintainer owns the final Hub cleanup
   PR; this plan only prepares the references (P5 step 10).

## 11. Blockers at the time of writing

- Gate #18 is open. The real cutover has not happened: staging bring-up,
  maintainer credentials, tester sign-off and the scheduler writer lock are
  still pending. The shutdown cannot open.
- The seven-day observation has not started.
- The redirect target, archive retention and MySQL ownership decisions are
  open questions above.

The plan is ready to execute when the gate opens; no step in it depends on
work that is not already documented in Hub or in this repository at the
baseline.
