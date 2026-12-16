# Wave 0.1 — Baseline snapshot and source manifest

Baseline inventory for the Control extraction from Hub to Ostia. This manifest covers every tracked path under `control/` at the pinned Hub SHA.

## Baseline

| Field             | Value                                                                               |
| ----------------- | ----------------------------------------------------------------------------------- |
| Ticket            | The-Resonance-Team/ostia#2 (map #1)                                                 |
| Owner             | API/data                                                                            |
| Written           | 2026-12-16                                                                          |
| Source repository | xirothedev/hub                                                                      |
| Source checkout   | /home/xiro/workspace/hub                                                            |
| Source plan       | docs/specs/provider-first-saas-rewrite.md                                           |
| Baseline SHA      | c73fb6313f0037290c0f4356d7d383545aa036d6                                            |
| Baseline date     | 2026-12-16T00:55:23+07:00                                                           |
| Baseline subject  | chore(openbot): back up the global skills and refresh the ai-job-search sync (#204) |
| Baseline command  | git -C /home/xiro/workspace/hub rev-parse HEAD                                      |
| Path scope        | Every tracked path under control/                                                   |
| Manifest paths    | 659                                                                                 |
| Drift reference   | 651 paths under control/ at plan baseline 916c3e3c (2026-12-15)                     |
| Drift result      | 8 added, 0 removed                                                                  |

The plan baseline in the source plan is `916c3e3c`. The map says not to use it as the migration baseline. It is used here only as the drift reference, so every difference from the plan count of 651 paths has an explanation.

## Reproduce

```sh
# Confirm the Hub checkout is at the baseline SHA
git -C /home/xiro/workspace/hub rev-parse HEAD

# Print the tracked path list from the pinned SHA
node scripts/migration/wave0-baseline.mjs --paths

# Verify this manifest against the pinned SHA (coverage, duplicates, columns, counts, drift)
node scripts/migration/wave0-baseline.mjs --check

# Show the drift list against the plan baseline of 651 paths
node scripts/migration/wave0-baseline.mjs --drift
```

The script reads the Hub checkout from `HUB_DIR` and defaults to `/home/xiro/workspace/hub`. It does not write to the Hub checkout. `--check` also verifies the count tables, section headers, baseline SHA and drift table against the rows and the plan baseline. `scripts/migration/wave0-plan-baseline.txt` holds the 651 paths from `916c3e3c`, extracted once through the GitHub trees API because that commit is not in the local Hub clone.

## Columns

| Column               | Meaning                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| path                 | Tracked path at the baseline SHA, relative to the Hub root.                                                                            |
| kind                 | code, fixture, policy-runtime, docs, qa, license, generated, config or asset. No path at this baseline is generated.                   |
| entry point          | Runtime or module entry that loads the file: http, function, worker, cli, route, module, barrel, script, or - for a support file.      |
| workspace dependency | Owning Hub workspace package. An arrow adds other Hub workspace packages that the file imports.                                        |
| consumer             | Product surface that uses the file, in Hub or in the target Ostia layout.                                                              |
| disposition          | port (carry into Ostia), replace (reimplement in the new architecture), retire (drop, no successor), archive (keep as reference only). |
| owner                | Team area that owns the disposition: API/data, Frontend, Platform, Docs, QA or Product.                                                |

### Disposition rationale

- Provider adapter code ports into its provider module. Capability adapter wiring, provider registry wiring and composition files are replaced by provider-first registration.
- Shared seams port: credential store and redaction, quota admission, routing, Flow policy, access keys and MCP access.
- Hosted D1 state and Vercel deployment files are archived or retired. Wave 7 imports their data.
- UI feature components and the UI kit port. Route files and the layout shell are replaced because the target changes layout.
- Docs port to the target doc tree. QA evidence archives with the baseline SHA. Runtime policy YAML ports as policy-runtime.

## Counts

### By disposition

| Disposition | Paths |
| ----------- | ----- |
| port        | 476   |
| replace     | 129   |
| archive     | 49    |
| retire      | 5     |

### By kind

| Kind           | Paths |
| -------------- | ----- |
| code           | 534   |
| qa             | 39    |
| config         | 27    |
| asset          | 23    |
| fixture        | 17    |
| docs           | 12    |
| policy-runtime | 4     |
| license        | 3     |

### By owner

| Owner    | Paths |
| -------- | ----- |
| API/data | 308   |
| Frontend | 282   |
| QA       | 39    |
| Platform | 19    |
| Docs     | 8     |
| Product  | 3     |

### By area

| Area         | Paths |
| ------------ | ----- |
| UI           | 285   |
| API          | 275   |
| Docs         | 49    |
| MCP          | 17    |
| Proxy        | 12    |
| State        | 10    |
| Deploy       | 7     |
| Control root | 2     |
| Scripts      | 2     |

## Drift versus the plan baseline (651 paths)

The pinned SHA has 659 paths under `control/`. The plan baseline has 651. 8 paths differ, all of them additions from commit 7823dcc7 (#203, "feat(control): shared tables, provider-first connections and navigation cleanup"). There are no removals. The plan also records 49 paths under `control/docs/`; the pinned SHA has 49, so that figure does not drift.

| Path                                                                          | Direction | Explanation                                                                                           |
| ----------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------- |
| control/GLOSSARY.md                                                           | added     | Added by #203 (7823dcc7): Control glossary. Port the Control terms; Hub-wide terms stay out of Ostia. |
| control/api/src/settings/oracle-cloud-connection.controller.ts                | added     | Added by #203: Oracle Cloud connection settings endpoint. Port into the oracle-cloud provider module. |
| control/api/src/settings/oracle-cloud-discovery.spec.ts                       | added     | Added by #203: spec for Oracle Cloud discovery. Port with its subject.                                |
| control/api/src/settings/oracle-cloud-discovery.ts                            | added     | Added by #203: Oracle Cloud region/credential discovery. Port into the oracle-cloud provider module.  |
| control/ui/src/features/connections/providers/oracle-cloud-connect.tsx        | added     | Added by #203: Oracle Cloud connect form. Port into the oracle-cloud UI feature.                      |
| control/ui/src/features/connections/providers/oracle-cloud-defaults.tsx       | added     | Added by #203: Oracle Cloud default values. Port into the oracle-cloud UI feature.                    |
| control/ui/src/features/connections/providers/oracle-cloud-publish.tsx        | added     | Added by #203: Oracle Cloud publish action. Port into the oracle-cloud UI feature.                    |
| control/ui/src/features/connections/providers/oracle-cloud-service-fields.tsx | added     | Added by #203: Oracle Cloud service fields. Port into the oracle-cloud UI feature.                    |

All eight drift paths sit inside Control and are in scope. #203 is the provider-first connection change that the target architecture builds on, so the drift does not contradict the plan. It makes the Oracle Cloud provider surface larger than the plan counted.

## Working tree review

The Hub working tree had these modified tracked files at snapshot time (2026-12-16, 02:08 +07). None is under `control/`, so none has a disposition in this manifest. They are outside Control. This manifest does not touch them.

| Path                                          | Note                                                                                          |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| infra/oracle-cloud/platform/budget.tf         | Outside Control. Uncommitted modification in the shared Hub checkout; no Control disposition. |
| infra/oracle-cloud/platform/compute.tf        | Outside Control. Uncommitted modification in the shared Hub checkout; no Control disposition. |
| infra/oracle-cloud/platform/quotas.tf         | Outside Control. Uncommitted modification in the shared Hub checkout; no Control disposition. |
| infra/oracle-cloud/platform/variables.tf      | Outside Control. Uncommitted modification in the shared Hub checkout; no Control disposition. |
| infra/oracle-cloud/services/guard.tf          | Outside Control. Uncommitted modification in the shared Hub checkout; no Control disposition. |
| infra/oracle-cloud/services/guard/function.py | Outside Control. Uncommitted modification in the shared Hub checkout; no Control disposition. |
| infra/oracle-cloud/services/outputs.tf        | Outside Control. Uncommitted modification in the shared Hub checkout; no Control disposition. |

## Manifest

### Control root (2 paths)

| path                | kind | entry point | workspace dependency | consumer       | disposition | owner |
| ------------------- | ---- | ----------- | -------------------- | -------------- | ----------- | ----- |
| control/GLOSSARY.md | docs | -           | -                    | migration team | port        | Docs  |
| control/README.md   | docs | -           | -                    | migration team | port        | Docs  |

### API · tooling (6 paths)

| path                            | kind   | entry point | workspace dependency | consumer  | disposition | owner    |
| ------------------------------- | ------ | ----------- | -------------------- | --------- | ----------- | -------- |
| control/api/.oxlintrc.json      | config | -           | @hub/control-api     | API build | replace     | API/data |
| control/api/nest-cli.json       | config | -           | @hub/control-api     | API build | replace     | API/data |
| control/api/package.json        | config | -           | @hub/control-api     | API build | replace     | API/data |
| control/api/tsconfig.build.json | config | -           | @hub/control-api     | API build | replace     | API/data |
| control/api/tsconfig.json       | config | -           | @hub/control-api     | API build | replace     | API/data |
| control/api/turbo.json          | config | -           | @hub/control-api     | API build | replace     | API/data |

### API · access-keys (8 paths)

| path                                                  | kind | entry point | workspace dependency                      | consumer                   | disposition | owner    |
| ----------------------------------------------------- | ---- | ----------- | ----------------------------------------- | -------------------------- | ----------- | -------- |
| control/api/src/access-keys/access-key-store.ts       | code | -           | @hub/control-api → @hub/control-contracts | gateway keys/MCP/dashboard | port        | API/data |
| control/api/src/access-keys/access-keys.controller.ts | code | http        | @hub/control-api → @hub/control-contracts | gateway keys/MCP/dashboard | port        | API/data |
| control/api/src/access-keys/ingress.ts                | code | -           | @hub/control-api                          | gateway keys/MCP/dashboard | port        | API/data |
| control/api/src/access-keys/key-issuance-scope.ts     | code | -           | @hub/control-api → @hub/control-contracts | gateway keys/MCP/dashboard | port        | API/data |
| control/api/src/access-keys/key-lifecycle.ts          | code | -           | @hub/control-api → @hub/control-contracts | gateway keys/MCP/dashboard | port        | API/data |
| control/api/src/access-keys/r2-access.spec.ts         | code | -           | @hub/control-api                          | cloudflare provider module | replace     | API/data |
| control/api/src/access-keys/r2-access.ts              | code | -           | @hub/control-api → @hub/control-contracts | cloudflare provider module | replace     | API/data |
| control/api/src/access-keys/search-results.ts         | code | -           | @hub/control-api → @hub/control-contracts | gateway keys/MCP/dashboard | port        | API/data |

### API · app (10 paths)

| path                              | kind | entry point | workspace dependency                      | consumer           | disposition | owner    |
| --------------------------------- | ---- | ----------- | ----------------------------------------- | ------------------ | ----------- | -------- |
| control/api/src/app.module.ts     | code | module      | @hub/control-api                          | API composition    | replace     | API/data |
| control/api/src/bootstrap.ts      | code | http        | @hub/control-api                          | hosted API ingress | replace     | API/data |
| control/api/src/config.ts         | code | -           | @hub/control-api                          | API composition    | replace     | API/data |
| control/api/src/data-dir.ts       | code | -           | @hub/control-api                          | local state        | replace     | API/data |
| control/api/src/hosted-state.ts   | code | -           | @hub/control-api → @hub/control-contracts | hosted state       | replace     | API/data |
| control/api/src/json-file.spec.ts | code | -           | @hub/control-api                          | API modules        | port        | API/data |
| control/api/src/json-file.ts      | code | -           | @hub/control-api                          | API modules        | port        | API/data |
| control/api/src/main.ts           | code | http        | @hub/control-api                          | local API server   | replace     | API/data |
| control/api/src/record.ts         | code | -           | @hub/control-api                          | API modules        | port        | API/data |
| control/api/src/vercel.ts         | code | function    | @hub/control-api                          | Vercel function    | replace     | API/data |

### API · capabilities (100 paths)

| path                                                                         | kind | entry point | workspace dependency                      | consumer                      | disposition | owner    |
| ---------------------------------------------------------------------------- | ---- | ----------- | ----------------------------------------- | ----------------------------- | ----------- | -------- |
| control/api/src/capabilities/ai/cloudflare-workers-ai.adapter.spec.ts        | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/ai/cloudflare-workers-ai.adapter.ts             | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/ai/context7-ai.adapter.spec.ts                  | code | -           | @hub/control-api                          | context7 provider module      | port        | API/data |
| control/api/src/capabilities/ai/context7-ai.adapter.ts                       | code | -           | @hub/control-api                          | context7 provider module      | port        | API/data |
| control/api/src/capabilities/ai/context7-usage.ts                            | code | -           | @hub/control-api                          | context7 provider module      | port        | API/data |
| control/api/src/capabilities/ai/index.spec.ts                                | code | -           | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/ai/index.ts                                     | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/cache/cloudflare-kv.adapter.spec.ts             | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/cache/cloudflare-kv.adapter.ts                  | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/cache/http.ts                                   | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/cache/index.ts                                  | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/cache/upstash-client.ts                         | code | -           | @hub/control-api                          | upstash provider module       | port        | API/data |
| control/api/src/capabilities/cache/upstash-redis.adapter.spec.ts             | code | -           | @hub/control-api                          | upstash provider module       | port        | API/data |
| control/api/src/capabilities/cache/upstash-redis.adapter.ts                  | code | -           | @hub/control-api                          | upstash provider module       | port        | API/data |
| control/api/src/capabilities/cloud-inventory/aws.adapter.ts                  | code | -           | @hub/control-api                          | aws provider module           | port        | API/data |
| control/api/src/capabilities/cloud-inventory/azure.adapter.ts                | code | -           | @hub/control-api                          | azure provider module         | port        | API/data |
| control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts         | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/cloud-inventory/google.adapter.ts               | code | -           | @hub/control-api                          | google provider module        | port        | API/data |
| control/api/src/capabilities/cloud-inventory/types.ts                        | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/compute/cloudflare-workers.adapter.spec.ts      | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/compute/cloudflare-workers.adapter.ts           | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/compute/github-actions.adapter.spec.ts          | code | -           | @hub/control-api                          | github provider module        | port        | API/data |
| control/api/src/capabilities/compute/github-actions.adapter.ts               | code | -           | @hub/control-api                          | github provider module        | port        | API/data |
| control/api/src/capabilities/compute/index.spec.ts                           | code | -           | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/compute/index.ts                                | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/compute/oracle-cloud-instances.adapter.spec.ts  | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/compute/oracle-cloud-instances.adapter.ts       | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/compute/supabase-edge-functions.adapter.spec.ts | code | -           | @hub/control-api                          | supabase provider module      | port        | API/data |
| control/api/src/capabilities/compute/supabase-edge-functions.adapter.ts      | code | -           | @hub/control-api                          | supabase provider module      | port        | API/data |
| control/api/src/capabilities/compute/vercel-deployments.adapter.spec.ts      | code | -           | @hub/control-api                          | vercel provider module        | port        | API/data |
| control/api/src/capabilities/compute/vercel-deployments.adapter.ts           | code | -           | @hub/control-api                          | vercel provider module        | port        | API/data |
| control/api/src/capabilities/credentials.spec.ts                             | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/credentials.ts                                  | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/database/cloudflare-d1.adapter.spec.ts          | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/database/cloudflare-d1.adapter.ts               | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/database/digest.ts                              | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/database/index.spec.ts                          | code | -           | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/database/index.ts                               | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/database/mongodb-atlas.adapter.spec.ts          | code | -           | @hub/control-api                          | mongodb-atlas provider module | port        | API/data |
| control/api/src/capabilities/database/mongodb-atlas.adapter.ts               | code | -           | @hub/control-api                          | mongodb-atlas provider module | port        | API/data |
| control/api/src/capabilities/database/neon.adapter.spec.ts                   | code | -           | @hub/control-api                          | neon provider module          | port        | API/data |
| control/api/src/capabilities/database/neon.adapter.ts                        | code | -           | @hub/control-api                          | neon provider module          | port        | API/data |
| control/api/src/capabilities/database/oracle-cloud-databases.adapter.spec.ts | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/database/oracle-cloud-databases.adapter.ts      | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/database/supabase.adapter.spec.ts               | code | -           | @hub/control-api                          | supabase provider module      | port        | API/data |
| control/api/src/capabilities/database/supabase.adapter.ts                    | code | -           | @hub/control-api                          | supabase provider module      | port        | API/data |
| control/api/src/capabilities/database/turso.adapter.spec.ts                  | code | -           | @hub/control-api                          | turso provider module         | port        | API/data |
| control/api/src/capabilities/database/turso.adapter.ts                       | code | -           | @hub/control-api                          | turso provider module         | port        | API/data |
| control/api/src/capabilities/http.spec.ts                                    | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/http.ts                                         | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/inventory-metadata.ts                           | code | -           | @hub/control-api → @hub/control-contracts | provider modules              | port        | API/data |
| control/api/src/capabilities/monitoring/grafana-cloud.adapter.spec.ts        | code | -           | @hub/control-api                          | grafana-cloud provider module | port        | API/data |
| control/api/src/capabilities/monitoring/grafana-cloud.adapter.ts             | code | -           | @hub/control-api                          | grafana-cloud provider module | port        | API/data |
| control/api/src/capabilities/monitoring/index.spec.ts                        | code | -           | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/monitoring/index.ts                             | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/monitoring/oracle-cloud-alarms.adapter.spec.ts  | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/monitoring/oracle-cloud-alarms.adapter.ts       | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/monitoring/oracle-cloud-costs.spec.ts           | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/monitoring/oracle-cloud-costs.ts                | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/monitoring/sentry.adapter.spec.ts               | code | -           | @hub/control-api                          | sentry provider module        | port        | API/data |
| control/api/src/capabilities/monitoring/sentry.adapter.ts                    | code | -           | @hub/control-api                          | sentry provider module        | port        | API/data |
| control/api/src/capabilities/network/cloudflare-zones.adapter.spec.ts        | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/network/cloudflare-zones.adapter.ts             | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/network/index.spec.ts                           | code | -           | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/network/index.ts                                | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/network/oracle-cloud-vcn.adapter.spec.ts        | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/network/oracle-cloud-vcn.adapter.ts             | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/oci-signature.ts                                | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/provision/cloudflare-d1.adapter.spec.ts         | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/provision/cloudflare-d1.adapter.ts              | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/provision/cloudflare-kv.adapter.spec.ts         | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/provision/cloudflare-kv.adapter.ts              | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/provision/cloudflare-queues.adapter.spec.ts     | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/provision/cloudflare-queues.adapter.ts          | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/provision/cloudflare-r2.adapter.spec.ts         | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/provision/cloudflare-r2.adapter.ts              | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/provision/http.ts                               | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/provision/index.spec.ts                         | code | -           | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/provision/index.ts                              | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/queue/cloudflare-queues.adapter.spec.ts         | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/queue/cloudflare-queues.adapter.ts              | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/queue/http.ts                                   | code | -           | @hub/control-api                          | provider modules              | port        | API/data |
| control/api/src/capabilities/queue/index.ts                                  | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/queue/upstash-qstash.adapter.spec.ts            | code | -           | @hub/control-api                          | upstash provider module       | port        | API/data |
| control/api/src/capabilities/queue/upstash-qstash.adapter.ts                 | code | -           | @hub/control-api                          | upstash provider module       | port        | API/data |
| control/api/src/capabilities/search/cloudflare-vectorize.adapter.ts          | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/search/firecrawl-search.adapter.spec.ts         | code | -           | @hub/control-api                          | firecrawl provider module     | port        | API/data |
| control/api/src/capabilities/search/firecrawl-search.adapter.ts              | code | -           | @hub/control-api                          | firecrawl provider module     | port        | API/data |
| control/api/src/capabilities/search/firecrawl-usage.ts                       | code | -           | @hub/control-api                          | firecrawl provider module     | port        | API/data |
| control/api/src/capabilities/search/index.spec.ts                            | code | -           | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/search/index.ts                                 | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/search/upstash-vector.adapter.ts                | code | -           | @hub/control-api                          | upstash provider module       | port        | API/data |
| control/api/src/capabilities/storage/cloudflare-r2.adapter.spec.ts           | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/storage/cloudflare-r2.adapter.ts                | code | -           | @hub/control-api                          | cloudflare provider module    | port        | API/data |
| control/api/src/capabilities/storage/index.spec.ts                           | code | -           | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/storage/index.ts                                | code | barrel      | @hub/control-api                          | capability composition        | replace     | API/data |
| control/api/src/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts    | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/storage/oracle-cloud-buckets.adapter.ts         | code | -           | @hub/control-api                          | oracle-cloud provider module  | port        | API/data |
| control/api/src/capabilities/storage/supabase-buckets.adapter.spec.ts        | code | -           | @hub/control-api                          | supabase provider module      | port        | API/data |
| control/api/src/capabilities/storage/supabase-buckets.adapter.ts             | code | -           | @hub/control-api                          | supabase provider module      | port        | API/data |

### API · credentials (18 paths)

| path                                                         | kind | entry point | workspace dependency                      | consumer                   | disposition | owner    |
| ------------------------------------------------------------ | ---- | ----------- | ----------------------------------------- | -------------------------- | ----------- | -------- |
| control/api/src/credentials/cloudflare-auth.ts               | code | -           | @hub/control-api                          | cloudflare provider module | port        | API/data |
| control/api/src/credentials/cloudflare-connection.ts         | code | -           | @hub/control-api                          | cloudflare provider module | port        | API/data |
| control/api/src/credentials/credential-adapters.module.ts    | code | module      | @hub/control-api                          | provider composition       | replace     | API/data |
| control/api/src/credentials/credential-adapters.spec.ts      | code | -           | @hub/control-api                          | provider composition       | replace     | API/data |
| control/api/src/credentials/credential-adapters.ts           | code | -           | @hub/control-api                          | provider composition       | replace     | API/data |
| control/api/src/credentials/credential-capability.adapter.ts | code | -           | @hub/control-api                          | provider composition       | replace     | API/data |
| control/api/src/credentials/credential-checks.ts             | code | -           | @hub/control-api → @hub/control-contracts | settings verification      | port        | API/data |
| control/api/src/credentials/credential-store.spec.ts         | code | -           | @hub/control-api                          | all provider modules       | port        | API/data |
| control/api/src/credentials/credential-store.ts              | code | -           | @hub/control-api                          | all provider modules       | port        | API/data |
| control/api/src/credentials/credentials.ts                   | code | -           | @hub/control-api                          | all provider modules       | port        | API/data |
| control/api/src/credentials/redact.spec.ts                   | code | -           | @hub/control-api                          | all provider modules       | port        | API/data |
| control/api/src/credentials/redact.ts                        | code | -           | @hub/control-api                          | all provider modules       | port        | API/data |
| control/api/src/credentials/redaction.service.spec.ts        | code | -           | @hub/control-api                          | all provider modules       | port        | API/data |
| control/api/src/credentials/redaction.service.ts             | code | -           | @hub/control-api                          | all provider modules       | port        | API/data |
| control/api/src/credentials/secret-document.spec.ts          | code | -           | @hub/control-api                          | all provider modules       | port        | API/data |
| control/api/src/credentials/secret-document.ts               | code | -           | @hub/control-api                          | all provider modules       | port        | API/data |
| control/api/src/credentials/stored-adapters.provider.ts      | code | -           | @hub/control-api                          | provider composition       | replace     | API/data |
| control/api/src/credentials/verify-credential.dto.ts         | code | -           | @hub/control-api → @hub/control-contracts | settings verification      | port        | API/data |

### API · flows (6 paths)

| path                                      | kind | entry point | workspace dependency                      | consumer     | disposition | owner    |
| ----------------------------------------- | ---- | ----------- | ----------------------------------------- | ------------ | ----------- | -------- |
| control/api/src/flows/flow-config.ts      | code | -           | @hub/control-api                          | flow runtime | port        | API/data |
| control/api/src/flows/flow-policy.ts      | code | -           | @hub/control-api → @hub/control-contracts | flow runtime | port        | API/data |
| control/api/src/flows/flows.controller.ts | code | http        | @hub/control-api → @hub/control-contracts | flow runtime | port        | API/data |
| control/api/src/flows/flows.ts            | code | -           | @hub/control-api → @hub/control-contracts | flow runtime | port        | API/data |
| control/api/src/flows/resource-runs.ts    | code | -           | @hub/control-api → @hub/control-contracts | flow runtime | port        | API/data |
| control/api/src/flows/yaml.d.ts           | code | -           | @hub/control-api                          | flow runtime | port        | API/data |

### API · health (3 paths)

| path                                             | kind | entry point | workspace dependency | consumer                 | disposition | owner    |
| ------------------------------------------------ | ---- | ----------- | -------------------- | ------------------------ | ----------- | -------- |
| control/api/src/health/health.controller.spec.ts | code | -           | @hub/control-api     | deployment health checks | port        | API/data |
| control/api/src/health/health.controller.ts      | code | http        | @hub/control-api     | deployment health checks | port        | API/data |
| control/api/src/health/health.module.ts          | code | module      | @hub/control-api     | deployment health checks | port        | API/data |

### API · mcp-access (2 paths)

| path                                                | kind | entry point | workspace dependency                      | consumer   | disposition | owner    |
| --------------------------------------------------- | ---- | ----------- | ----------------------------------------- | ---------- | ----------- | -------- |
| control/api/src/mcp-access/mcp-access.controller.ts | code | http        | @hub/control-api → @hub/control-contracts | MCP remote | port        | API/data |
| control/api/src/mcp-access/mcp-policy.ts            | code | -           | @hub/control-api → @hub/control-contracts | MCP remote | port        | API/data |

### API · network (3 paths)

| path                                          | kind | entry point | workspace dependency | consumer         | disposition | owner    |
| --------------------------------------------- | ---- | ----------- | -------------------- | ---------------- | ----------- | -------- |
| control/api/src/network/network-config.ts     | code | -           | @hub/control-api     | provider modules | port        | API/data |
| control/api/src/network/network.controller.ts | code | http        | @hub/control-api     | provider modules | port        | API/data |
| control/api/src/network/network.module.ts     | code | module      | @hub/control-api     | provider modules | port        | API/data |

### API · notifications (9 paths)

| path                                                             | kind | entry point | workspace dependency | consumer             | disposition | owner    |
| ---------------------------------------------------------------- | ---- | ----------- | -------------------- | -------------------- | ----------- | -------- |
| control/api/src/notifications/cloudflare-email.adapter.spec.ts   | code | -           | @hub/control-api     | notification routing | port        | API/data |
| control/api/src/notifications/cloudflare-email.adapter.ts        | code | -           | @hub/control-api     | notification routing | port        | API/data |
| control/api/src/notifications/notification-adapters.ts           | code | -           | @hub/control-api     | notification routing | port        | API/data |
| control/api/src/notifications/notification-capability.adapter.ts | code | -           | @hub/control-api     | notification routing | port        | API/data |
| control/api/src/notifications/notification.ts                    | code | -           | @hub/control-api     | notification routing | port        | API/data |
| control/api/src/notifications/oci-ons.adapter.spec.ts            | code | -           | @hub/control-api     | notification routing | port        | API/data |
| control/api/src/notifications/oci-ons.adapter.ts                 | code | -           | @hub/control-api     | notification routing | port        | API/data |
| control/api/src/notifications/resend.adapter.spec.ts             | code | -           | @hub/control-api     | notification routing | port        | API/data |
| control/api/src/notifications/resend.adapter.ts                  | code | -           | @hub/control-api     | notification routing | port        | API/data |

### API · operations (8 paths)

| path                                                  | kind | entry point | workspace dependency                      | consumer                   | disposition | owner    |
| ----------------------------------------------------- | ---- | ----------- | ----------------------------------------- | -------------------------- | ----------- | -------- |
| control/api/src/operations/actor.ts                   | code | -           | @hub/control-api                          | dashboard analytics/system | port        | API/data |
| control/api/src/operations/analytics-coverage.spec.ts | code | -           | @hub/control-api → @hub/control-contracts | dashboard analytics/system | port        | API/data |
| control/api/src/operations/analytics-coverage.ts      | code | -           | @hub/control-api → @hub/control-contracts | dashboard analytics/system | port        | API/data |
| control/api/src/operations/control-records.ts         | code | -           | @hub/control-api                          | dashboard analytics/system | port        | API/data |
| control/api/src/operations/observations.ts            | code | -           | @hub/control-api → @hub/control-contracts | dashboard analytics/system | port        | API/data |
| control/api/src/operations/operations.controller.ts   | code | http        | @hub/control-api → @hub/control-contracts | dashboard analytics/system | port        | API/data |
| control/api/src/operations/quota-sampler.spec.ts      | code | -           | @hub/control-api                          | dashboard analytics/system | port        | API/data |
| control/api/src/operations/quota-sampler.ts           | code | -           | @hub/control-api                          | dashboard analytics/system | port        | API/data |

### API · providers (12 paths)

| path                                                           | kind | entry point | workspace dependency                      | consumer             | disposition | owner    |
| -------------------------------------------------------------- | ---- | ----------- | ----------------------------------------- | -------------------- | ----------- | -------- |
| control/api/src/providers/capability-adapter-registry.spec.ts  | code | -           | @hub/control-api                          | provider composition | replace     | API/data |
| control/api/src/providers/capability-adapter-registry.ts       | code | -           | @hub/control-api                          | provider composition | replace     | API/data |
| control/api/src/providers/capability-adapter.ts                | code | -           | @hub/control-api → @hub/control-contracts | provider composition | replace     | API/data |
| control/api/src/providers/capability-adapters.provider.spec.ts | code | -           | @hub/control-api                          | provider composition | replace     | API/data |
| control/api/src/providers/capability-adapters.provider.ts      | code | -           | @hub/control-api                          | provider composition | replace     | API/data |
| control/api/src/providers/capability.ts                        | code | -           | @hub/control-api → @hub/control-contracts | provider directory   | port        | API/data |
| control/api/src/providers/provider-catalog.ts                  | code | -           | @hub/control-api                          | provider directory   | port        | API/data |
| control/api/src/providers/provider-registry.spec.ts            | code | -           | @hub/control-api                          | provider composition | replace     | API/data |
| control/api/src/providers/provider-registry.ts                 | code | -           | @hub/control-api                          | provider composition | replace     | API/data |
| control/api/src/providers/provider.ts                          | code | -           | @hub/control-api → @hub/control-contracts | provider directory   | port        | API/data |
| control/api/src/providers/providers.controller.ts              | code | http        | @hub/control-api                          | provider directory   | port        | API/data |
| control/api/src/providers/providers.module.ts                  | code | module      | @hub/control-api                          | provider composition | replace     | API/data |

### API · proxy (3 paths)

| path                                      | kind | entry point | workspace dependency | consumer                | disposition | owner    |
| ----------------------------------------- | ---- | ----------- | -------------------- | ----------------------- | ----------- | -------- |
| control/api/src/proxy/proxy-status.ts     | code | -           | @hub/control-api     | dashboard system health | port        | API/data |
| control/api/src/proxy/proxy.controller.ts | code | http        | @hub/control-api     | dashboard system health | port        | API/data |
| control/api/src/proxy/proxy.module.ts     | code | module      | @hub/control-api     | dashboard system health | port        | API/data |

### API · quotas (23 paths)

| path                                                          | kind | entry point | workspace dependency                      | consumer              | disposition | owner    |
| ------------------------------------------------------------- | ---- | ----------- | ----------------------------------------- | --------------------- | ----------- | -------- |
| control/api/src/quotas/collectors/allowance.ts                | code | -           | @hub/control-api → @hub/control-contracts | quota collectors      | port        | API/data |
| control/api/src/quotas/collectors/collector-registry.spec.ts  | code | -           | @hub/control-api                          | collector composition | replace     | API/data |
| control/api/src/quotas/collectors/collector-registry.ts       | code | -           | @hub/control-api                          | collector composition | replace     | API/data |
| control/api/src/quotas/collectors/collectors.module.ts        | code | module      | @hub/control-api                          | collector composition | replace     | API/data |
| control/api/src/quotas/collectors/context7.collector.ts       | code | -           | @hub/control-api                          | quota collectors      | port        | API/data |
| control/api/src/quotas/collectors/firecrawl.collector.spec.ts | code | -           | @hub/control-api                          | quota collectors      | port        | API/data |
| control/api/src/quotas/collectors/firecrawl.collector.ts      | code | -           | @hub/control-api                          | quota collectors      | port        | API/data |
| control/api/src/quotas/collectors/provider-usage.ts           | code | -           | @hub/control-api                          | quota collectors      | port        | API/data |
| control/api/src/quotas/collectors/resend.collector.ts         | code | -           | @hub/control-api                          | quota collectors      | port        | API/data |
| control/api/src/quotas/collectors/upstash.collector.spec.ts   | code | -           | @hub/control-api                          | quota collectors      | port        | API/data |
| control/api/src/quotas/collectors/upstash.collector.ts        | code | -           | @hub/control-api                          | quota collectors      | port        | API/data |
| control/api/src/quotas/drift-forum.ts                         | code | -           | @hub/control-api                          | operations            | port        | API/data |
| control/api/src/quotas/free-allowance.guard.spec.ts           | code | -           | @hub/control-api                          | API write routes      | port        | API/data |
| control/api/src/quotas/free-allowance.guard.ts                | code | -           | @hub/control-api                          | API write routes      | port        | API/data |
| control/api/src/quotas/provider-allowances.spec.ts            | code | -           | @hub/control-api                          | routing               | port        | API/data |
| control/api/src/quotas/provider-allowances.ts                 | code | -           | @hub/control-api → @hub/control-contracts | routing               | port        | API/data |
| control/api/src/quotas/quota-config.ts                        | code | -           | @hub/control-api                          | quota policy          | replace     | API/data |
| control/api/src/quotas/quota-counter.ts                       | code | -           | @hub/control-api                          | hosted state          | replace     | API/data |
| control/api/src/quotas/quota-report.ts                        | code | -           | @hub/control-api → @hub/control-contracts | dashboard             | port        | API/data |
| control/api/src/quotas/quota-tracker.spec.ts                  | code | -           | @hub/control-api                          | routing               | port        | API/data |
| control/api/src/quotas/quota-tracker.ts                       | code | -           | @hub/control-api                          | routing               | port        | API/data |
| control/api/src/quotas/quota.ts                               | code | -           | @hub/control-api → @hub/control-contracts | routing               | port        | API/data |
| control/api/src/quotas/quotas.controller.ts                   | code | http        | @hub/control-api → @hub/control-contracts | dashboard/MCP         | port        | API/data |

### API · routing (8 paths)

| path                                          | kind | entry point | workspace dependency                      | consumer    | disposition | owner    |
| --------------------------------------------- | ---- | ----------- | ----------------------------------------- | ----------- | ----------- | -------- |
| control/api/src/routing/decision-log.ts       | code | -           | @hub/control-api → @hub/control-contracts | API routing | port        | API/data |
| control/api/src/routing/operator-query.ts     | code | -           | @hub/control-api → @hub/control-contracts | API routing | port        | API/data |
| control/api/src/routing/router.spec.ts        | code | -           | @hub/control-api                          | API routing | port        | API/data |
| control/api/src/routing/router.ts             | code | -           | @hub/control-api → @hub/control-contracts | API routing | port        | API/data |
| control/api/src/routing/routing-decision.ts   | code | -           | @hub/control-api → @hub/control-contracts | API routing | port        | API/data |
| control/api/src/routing/routing-pin.ts        | code | -           | @hub/control-api                          | API routing | port        | API/data |
| control/api/src/routing/routing.controller.ts | code | http        | @hub/control-api → @hub/control-contracts | API routing | port        | API/data |
| control/api/src/routing/routing.module.ts     | code | module      | @hub/control-api                          | API routing | port        | API/data |

### API · settings (12 paths)

| path                                                           | kind | entry point | workspace dependency                      | consumer                     | disposition | owner    |
| -------------------------------------------------------------- | ---- | ----------- | ----------------------------------------- | ---------------------------- | ----------- | -------- |
| control/api/src/settings/cloudflare-connection.controller.ts   | code | http        | @hub/control-api                          | cloudflare provider module   | replace     | API/data |
| control/api/src/settings/credentials-vault.controller.ts       | code | http        | @hub/control-api                          | oracle-cloud provider module | port        | API/data |
| control/api/src/settings/credentials-vault.spec.ts             | code | -           | @hub/control-api                          | oracle-cloud provider module | port        | API/data |
| control/api/src/settings/credentials-vault.ts                  | code | -           | @hub/control-api                          | oracle-cloud provider module | port        | API/data |
| control/api/src/settings/oracle-cloud-connection.controller.ts | code | http        | @hub/control-api                          | oracle-cloud provider module | port        | API/data |
| control/api/src/settings/oracle-cloud-discovery.spec.ts        | code | -           | @hub/control-api                          | oracle-cloud provider module | port        | API/data |
| control/api/src/settings/oracle-cloud-discovery.ts             | code | -           | @hub/control-api → @hub/control-contracts | oracle-cloud provider module | port        | API/data |
| control/api/src/settings/settings-store.spec.ts                | code | -           | @hub/control-api                          | hosted state                 | replace     | API/data |
| control/api/src/settings/settings-store.ts                     | code | -           | @hub/control-api → @hub/control-contracts | hosted state                 | replace     | API/data |
| control/api/src/settings/settings.controller.ts                | code | http        | @hub/control-api → @hub/control-contracts | dashboard settings/MCP       | port        | API/data |
| control/api/src/settings/settings.module.ts                    | code | module      | @hub/control-api                          | API composition              | replace     | API/data |
| control/api/src/settings/whoami.controller.ts                  | code | http        | @hub/control-api → @hub/control-contracts | dashboard settings/MCP       | port        | API/data |

### API · shared (2 paths)

| path                                     | kind | entry point | workspace dependency | consumer    | disposition | owner    |
| ---------------------------------------- | ---- | ----------- | -------------------- | ----------- | ----------- | -------- |
| control/api/src/shared/ttl-cache.spec.ts | code | -           | @hub/control-api     | API modules | port        | API/data |
| control/api/src/shared/ttl-cache.ts      | code | -           | @hub/control-api     | API modules | port        | API/data |

### API · tests (42 paths)

| path                                                     | kind    | entry point | workspace dependency                      | consumer          | disposition | owner    |
| -------------------------------------------------------- | ------- | ----------- | ----------------------------------------- | ----------------- | ----------- | -------- |
| control/api/test/analytics.e2e-spec.ts                   | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/contract/cloudflare.contract.spec.ts    | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/context7.contract.spec.ts      | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/firecrawl.contract.spec.ts     | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/github.contract.spec.ts        | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/grafana-cloud.contract.spec.ts | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/mongodb-atlas.contract.spec.ts | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/neon.contract.spec.ts          | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/oracle-cloud.contract.spec.ts  | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/resend.contract.spec.ts        | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/sentry.contract.spec.ts        | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/supabase.contract.spec.ts      | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/turso.contract.spec.ts         | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/upstash.contract.spec.ts       | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/contract/vercel.contract.spec.ts        | code    | -           | @hub/control-api                          | CI contract tests | port        | API/data |
| control/api/test/flow-policy.e2e-spec.ts                 | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/flows.e2e-spec.ts                       | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/free-allowance.e2e-spec.ts              | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/health.e2e-spec.ts                      | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/network.e2e-spec.ts                     | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/providers.e2e-spec.ts                   | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/provision.e2e-spec.ts                   | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/proxy.e2e-spec.ts                       | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/quota-tracker.tear.ts                   | code    | -           | @hub/control-api                          | CI property tests | port        | API/data |
| control/api/test/quotas.e2e-spec.ts                      | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/real/real-crud.spec.ts                  | code    | -           | @hub/control-api                          | manual live smoke | retire      | API/data |
| control/api/test/routing.e2e-spec.ts                     | code    | -           | @hub/control-api                          | CI e2e            | replace     | API/data |
| control/api/test/settings.e2e-spec.ts                    | code    | -           | @hub/control-api → @hub/control-contracts | CI e2e            | replace     | API/data |
| control/api/test/support/credentials.ts                  | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/emulate-server.ts               | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fake-server.ts                  | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/cloudflare.ts             | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/context7.ts               | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/firecrawl.ts              | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/grafana-cloud.ts          | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/neon.ts                   | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/oracle-cloud.ts           | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/sentry.ts                 | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/supabase.ts               | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/turso.ts                  | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/support/fakes/upstash.ts                | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |
| control/api/test/temp-data-dir.ts                        | fixture | -           | @hub/control-api                          | API tests         | port        | API/data |

### Deploy (7 paths)

| path                           | kind   | entry point | workspace dependency | consumer          | disposition | owner    |
| ------------------------------ | ------ | ----------- | -------------------- | ----------------- | ----------- | -------- |
| control/deploy/build.sh        | code   | script      | -                    | Vercel deployment | replace     | Platform |
| control/deploy/bunfig.toml     | config | -           | -                    | Vercel deployment | replace     | Platform |
| control/deploy/control.mjs     | code   | function    | -                    | Vercel deployment | replace     | Platform |
| control/deploy/ignore.sh       | code   | script      | -                    | Vercel deployment | retire      | Platform |
| control/deploy/stage.py        | code   | script      | -                    | Vercel deployment | replace     | Platform |
| control/deploy/vercel-build.sh | code   | script      | -                    | Vercel deployment | retire      | Platform |
| control/deploy/vercel.json     | config | -           | -                    | Vercel deployment | retire      | Platform |

### Docs · runtime policy (4 paths)

| path                                           | kind           | entry point | workspace dependency | consumer                      | disposition | owner    |
| ---------------------------------------------- | -------------- | ----------- | -------------------- | ----------------------------- | ----------- | -------- |
| control/docs/access-flows/catalog.schema.json  | policy-runtime | -           | -                    | flow runtime + access ingress | port        | API/data |
| control/docs/access-flows/catalog.yaml         | policy-runtime | -           | -                    | flow runtime + access ingress | port        | API/data |
| control/docs/access-flows/policies.schema.json | policy-runtime | -           | -                    | flow runtime + access ingress | port        | API/data |
| control/docs/access-flows/policies.yaml        | policy-runtime | -           | -                    | flow runtime + access ingress | port        | API/data |

### Docs · architecture (6 paths)

| path                                      | kind | entry point | workspace dependency | consumer       | disposition | owner |
| ----------------------------------------- | ---- | ----------- | -------------------- | -------------- | ----------- | ----- |
| control/docs/analytics-center.md          | docs | -           | -                    | migration team | port        | Docs  |
| control/docs/architecture.md              | docs | -           | -                    | migration team | port        | Docs  |
| control/docs/crossplane-evaluation.md     | docs | -           | -                    | migration team | archive     | Docs  |
| control/docs/flow-implementation-guide.md | docs | -           | -                    | migration team | port        | Docs  |
| control/docs/production-readiness.md      | docs | -           | -                    | migration team | port        | Docs  |
| control/docs/quota-policy-review.md       | docs | -           | -                    | migration team | port        | Docs  |

### Docs · QA evidence (39 paths)

| path                                                              | kind | entry point | workspace dependency | consumer   | disposition | owner |
| ----------------------------------------------------------------- | ---- | ----------- | -------------------- | ---------- | ----------- | ----- |
| control/docs/qa/2026-12-15/analytics-before.png                   | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/analytics-error.png                    | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/analytics-full.png                     | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/analytics-grouped-provider.png         | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/analytics-history-after.png            | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/analytics-history-before.png           | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/analytics-mobile.png                   | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/analytics-no-data.png                  | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/analytics-partial.png                  | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/oracle-cloud.md                        | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-after-1440.png                | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-after-dark.png                | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-after-empty.png               | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-after-many-proxy-offline.png  | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-after-mobile.png              | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-after-provider-stack.png      | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-after-single.png              | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-after-stale.png               | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-before-1440.png               | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-before-empty.png              | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-before-many-proxy-offline.png | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-before-mobile.png             | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/overview-before-single.png             | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/provider-services-after-dark.png       | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/provider-services-after-light.png      | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/provider-services-banner.png           | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/provider-services-before-dark.png      | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/provider-services-before-light.png     | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/provider-services-empty.png            | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/provider-services-error.png            | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/provider-services-expanded.png         | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/provider-services-mobile.png           | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/quotas-after-mobile.png                | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/quotas-after.png                       | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/quotas-before-mobile.png               | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/quotas-before.png                      | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/services-before-dark.png               | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/services-before-light.png              | qa   | -           | -                    | QA archive | archive     | QA    |
| control/docs/qa/2026-12-15/services.md                            | qa   | -           | -                    | QA archive | archive     | QA    |

### MCP (17 paths)

| path                                      | kind   | entry point | workspace dependency                      | consumer                   | disposition | owner    |
| ----------------------------------------- | ------ | ----------- | ----------------------------------------- | -------------------------- | ----------- | -------- |
| control/mcp/.oxlintrc.json                | config | -           | @hub/control-mcp                          | MCP build                  | replace     | API/data |
| control/mcp/README.md                     | docs   | -           | @hub/control-mcp                          | MCP operators              | port        | API/data |
| control/mcp/package.json                  | config | -           | @hub/control-mcp                          | MCP build                  | replace     | API/data |
| control/mcp/src/config.ts                 | code   | -           | @hub/control-mcp                          | MCP clients                | port        | API/data |
| control/mcp/src/control-client.ts         | code   | -           | @hub/control-mcp → @hub/control-contracts | MCP clients                | port        | API/data |
| control/mcp/src/main.ts                   | code   | cli         | @hub/control-mcp                          | MCP clients (stdio)        | port        | API/data |
| control/mcp/src/remote/access-identity.ts | code   | -           | @hub/control-mcp                          | MCP clients (remote OAuth) | port        | API/data |
| control/mcp/src/remote/bridge.ts          | code   | -           | @hub/control-mcp → @hub/control-contracts | MCP clients (remote OAuth) | port        | API/data |
| control/mcp/src/remote/consent.ts         | code   | -           | @hub/control-mcp → @hub/control-contracts | MCP clients (remote OAuth) | port        | API/data |
| control/mcp/src/remote/worker.ts          | code   | worker      | @hub/control-mcp                          | MCP clients (remote OAuth) | port        | API/data |
| control/mcp/src/server.ts                 | code   | -           | @hub/control-mcp                          | MCP clients                | port        | API/data |
| control/mcp/src/tools.ts                  | code   | -           | @hub/control-mcp                          | MCP clients                | port        | API/data |
| control/mcp/test/remote-oauth.test.ts     | code   | -           | @hub/control-mcp                          | CI (MCP)                   | port        | API/data |
| control/mcp/test/smoke.test.ts            | code   | -           | @hub/control-mcp                          | CI (MCP)                   | port        | API/data |
| control/mcp/tsconfig.json                 | config | -           | @hub/control-mcp                          | MCP build                  | replace     | API/data |
| control/mcp/turbo.json                    | config | -           | @hub/control-mcp                          | MCP build                  | replace     | API/data |
| control/mcp/wrangler.jsonc                | config | -           | @hub/control-mcp                          | MCP build                  | replace     | API/data |

### Proxy (12 paths)

| path                                         | kind   | entry point | workspace dependency | consumer                | disposition | owner    |
| -------------------------------------------- | ------ | ----------- | -------------------- | ----------------------- | ----------- | -------- |
| control/proxy/.oxlintrc.json                 | config | -           | @hub/control-proxy   | proxy build             | replace     | Platform |
| control/proxy/README.md                      | docs   | -           | @hub/control-proxy   | proxy operators         | port        | Platform |
| control/proxy/package.json                   | config | -           | @hub/control-proxy   | proxy build             | replace     | Platform |
| control/proxy/src/config.ts                  | code   | -           | @hub/control-proxy   | MySQL clients (tailnet) | port        | Platform |
| control/proxy/src/main.ts                    | code   | cli         | @hub/control-proxy   | MySQL clients (tailnet) | port        | Platform |
| control/proxy/src/metrics.ts                 | code   | -           | @hub/control-proxy   | MySQL clients (tailnet) | port        | Platform |
| control/proxy/src/proxy.ts                   | code   | -           | @hub/control-proxy   | MySQL clients (tailnet) | port        | Platform |
| control/proxy/src/status.ts                  | code   | -           | @hub/control-proxy   | MySQL clients (tailnet) | port        | Platform |
| control/proxy/test/mysql.integration.test.ts | code   | -           | @hub/control-proxy   | CI (proxy)              | port        | Platform |
| control/proxy/test/proxy.test.ts             | code   | -           | @hub/control-proxy   | CI (proxy)              | port        | Platform |
| control/proxy/tsconfig.json                  | config | -           | @hub/control-proxy   | proxy build             | replace     | Platform |
| control/proxy/turbo.json                     | config | -           | @hub/control-proxy   | proxy build             | replace     | Platform |

### Scripts (2 paths)

| path                                     | kind | entry point | workspace dependency | consumer          | disposition | owner    |
| ---------------------------------------- | ---- | ----------- | -------------------- | ----------------- | ----------- | -------- |
| control/scripts/review-quota-sources.py  | code | script      | -                    | migration tooling | port        | API/data |
| control/scripts/validate-access-flows.ts | code | script      | -                    | migration tooling | port        | API/data |

### State (10 paths)

| path                                                 | kind   | entry point | workspace dependency | consumer                   | disposition | owner    |
| ---------------------------------------------------- | ------ | ----------- | -------------------- | -------------------------- | ----------- | -------- |
| control/state/index.mjs                              | code   | worker      | -                    | control API (hosted state) | archive     | API/data |
| control/state/migrations/0001_state.sql              | code   | -           | -                    | control API (hosted state) | archive     | API/data |
| control/state/migrations/0002_operator_workflows.sql | code   | -           | -                    | control API (hosted state) | archive     | API/data |
| control/state/migrations/0003_hosted_accounts.sql    | code   | -           | -                    | control API (hosted state) | archive     | API/data |
| control/state/migrations/0004_access_keys.sql        | code   | -           | -                    | control API (hosted state) | archive     | API/data |
| control/state/migrations/0005_control_records.sql    | code   | -           | -                    | control API (hosted state) | archive     | API/data |
| control/state/migrations/0006_quota_windows.sql      | code   | -           | -                    | control API (hosted state) | archive     | API/data |
| control/state/migrations/0007_collector_runs.sql     | code   | -           | -                    | control API (hosted state) | archive     | API/data |
| control/state/test/storage.mjs                       | code   | -           | -                    | control API (hosted state) | archive     | API/data |
| control/state/wrangler.json                          | config | -           | -                    | control API (hosted state) | retire      | API/data |

### UI · tooling and docs (12 paths)

| path                            | kind    | entry point | workspace dependency | consumer           | disposition | owner    |
| ------------------------------- | ------- | ----------- | -------------------- | ------------------ | ----------- | -------- |
| control/ui/.gitignore           | config  | -           | @hub/control-ui      | UI build           | replace     | Frontend |
| control/ui/.oxlintrc.json       | config  | -           | @hub/control-ui      | UI build           | replace     | Frontend |
| control/ui/AGENTS.md            | docs    | -           | @hub/control-ui      | frontend team      | port        | Frontend |
| control/ui/DESIGN.md            | docs    | -           | @hub/control-ui      | frontend team      | port        | Frontend |
| control/ui/LICENSE              | license | -           | @hub/control-ui      | release compliance | port        | Product  |
| control/ui/components.json      | config  | -           | @hub/control-ui      | UI build           | replace     | Frontend |
| control/ui/next.config.ts       | config  | -           | @hub/control-ui      | UI build           | replace     | Frontend |
| control/ui/package.json         | config  | -           | @hub/control-ui      | UI build           | replace     | Frontend |
| control/ui/playwright.config.ts | config  | -           | @hub/control-ui      | UI build           | replace     | Frontend |
| control/ui/postcss.config.mjs   | config  | -           | @hub/control-ui      | UI build           | replace     | Frontend |
| control/ui/tsconfig.json        | config  | -           | @hub/control-ui      | UI build           | replace     | Frontend |
| control/ui/turbo.json           | config  | -           | @hub/control-ui      | UI build           | replace     | Frontend |

### UI · property tests (2 paths)

| path                        | kind | entry point | workspace dependency | consumer               | disposition | owner    |
| --------------------------- | ---- | ----------- | -------------------- | ---------------------- | ----------- | -------- |
| control/ui/bombadil/run.sh  | code | -           | @hub/control-ui      | CI (UI property tests) | port        | Frontend |
| control/ui/bombadil/spec.ts | code | -           | @hub/control-ui      | CI (UI property tests) | port        | Frontend |

### UI · e2e (10 paths)

| path                                     | kind    | entry point | workspace dependency                     | consumer    | disposition | owner    |
| ---------------------------------------- | ------- | ----------- | ---------------------------------------- | ----------- | ----------- | -------- |
| control/ui/e2e/access-keys.spec.ts       | code    | -           | @hub/control-ui → @hub/control-contracts | CI (UI e2e) | port        | Frontend |
| control/ui/e2e/analytics.fixtures.ts     | fixture | -           | @hub/control-ui → @hub/control-contracts | CI (UI e2e) | port        | Frontend |
| control/ui/e2e/analytics.reports.ts      | code    | -           | @hub/control-ui → @hub/control-contracts | CI (UI e2e) | port        | Frontend |
| control/ui/e2e/analytics.spec.ts         | code    | -           | @hub/control-ui                          | CI (UI e2e) | port        | Frontend |
| control/ui/e2e/oracle-cloud.spec.ts      | code    | -           | @hub/control-ui → @hub/control-contracts | CI (UI e2e) | port        | Frontend |
| control/ui/e2e/overview.fixtures.ts      | fixture | -           | @hub/control-ui → @hub/control-contracts | CI (UI e2e) | port        | Frontend |
| control/ui/e2e/overview.spec.ts          | code    | -           | @hub/control-ui                          | CI (UI e2e) | port        | Frontend |
| control/ui/e2e/provider-services.spec.ts | code    | -           | @hub/control-ui                          | CI (UI e2e) | port        | Frontend |
| control/ui/e2e/quotas.spec.ts            | code    | -           | @hub/control-ui → @hub/control-contracts | CI (UI e2e) | port        | Frontend |
| control/ui/e2e/services.fixtures.ts      | fixture | -           | @hub/control-ui → @hub/control-contracts | CI (UI e2e) | port        | Frontend |

### UI · public assets (25 paths)

| path                                                 | kind    | entry point | workspace dependency | consumer           | disposition | owner    |
| ---------------------------------------------------- | ------- | ----------- | -------------------- | ------------------ | ----------- | -------- |
| control/ui/public/avatars/operator.svg               | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/control-mark.png            | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/favicon.png                 | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/favicon.svg                 | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/favicon_light.png           | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/favicon_light.svg           | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/LICENSE.txt       | license | -           | @hub/control-ui      | release compliance | port        | Product  |
| control/ui/public/images/providers/SOURCES.md        | license | -           | @hub/control-ui      | release compliance | port        | Product  |
| control/ui/public/images/providers/aws.svg           | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/azure.svg         | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/cloudflare.svg    | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/context7.svg      | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/firecrawl.svg     | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/github.svg        | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/google-cloud.svg  | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/grafana-cloud.svg | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/mongodb-atlas.svg | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/neon.svg          | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/oracle-cloud.svg  | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/resend.svg        | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/sentry.svg        | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/supabase.svg      | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/turso.svg         | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/upstash.svg       | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |
| control/ui/public/images/providers/vercel.svg        | asset   | -           | @hub/control-ui      | dashboard assets   | port        | Frontend |

### UI · routes (28 paths)

| path                                                                          | kind | entry point | workspace dependency                     | consumer         | disposition | owner    |
| ----------------------------------------------------------------------------- | ---- | ----------- | ---------------------------------------- | ---------------- | ----------- | -------- |
| control/ui/src/app/(dashboard)/analytics/history/page.tsx                     | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/analytics/page.tsx                             | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/analytics/quotas/page.tsx                      | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/api-keys/layout.tsx                            | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/api-keys/manage/page.tsx                       | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/api-keys/new/page.tsx                          | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/api-keys/page.tsx                              | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/connections/page.tsx                           | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/connections/providers/[provider_name]/page.tsx | code | route       | @hub/control-ui → @hub/control-contracts | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/connections/providers/detail/page.tsx          | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/connections/providers/page.tsx                 | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/credentials/page.tsx                           | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/flows/page.tsx                                 | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/inventory/page.tsx                             | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/layout.tsx                                     | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/mcp-access/page.tsx                            | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/page.tsx                                       | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/providers/page.tsx                             | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/quotas/page.tsx                                | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/services/page.tsx                              | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/settings/appearance/page.tsx                   | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/settings/layout.tsx                            | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/settings/page.tsx                              | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/(dashboard)/system/page.tsx                                | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/error.tsx                                                  | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/globals.css                                                | code | -           | @hub/control-ui                          | dashboard styles | port        | Frontend |
| control/ui/src/app/layout.tsx                                                 | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |
| control/ui/src/app/not-found.tsx                                              | code | route       | @hub/control-ui                          | dashboard routes | replace     | Frontend |

### UI · foundation (37 paths)

| path                                                   | kind | entry point | workspace dependency                     | consumer  | disposition | owner    |
| ------------------------------------------------------ | ---- | ----------- | ---------------------------------------- | --------- | ----------- | -------- |
| control/ui/src/assets/clerk-full-logo.tsx              | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/clerk-logo.tsx                   | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-dir.tsx              | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-layout-compact.tsx   | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-layout-default.tsx   | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-layout-full.tsx      | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-sidebar-floating.tsx | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-sidebar-inset.tsx    | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-sidebar-sidebar.tsx  | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-theme-dark.tsx       | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-theme-light.tsx      | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/custom/icon-theme-system.tsx     | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/assets/logo.tsx                         | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/config/fonts.ts                         | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/context/direction-provider.tsx          | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/context/font-provider.tsx               | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/context/layout-provider.tsx             | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/context/theme-provider.tsx              | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/hooks/use-api-resource.ts               | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/hooks/use-hydrated.ts                   | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/hooks/use-mobile.tsx                    | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/lib/access-key-links.ts                 | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/lib/connection-status.ts                | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/lib/control-api.ts                      | code | -           | @hub/control-ui → @hub/control-contracts | dashboard | port        | Frontend |
| control/ui/src/lib/control-links.ts                    | code | -           | @hub/control-ui → @hub/control-contracts | dashboard | port        | Frontend |
| control/ui/src/lib/cookies.ts                          | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/lib/flow-api.ts                         | code | -           | @hub/control-ui → @hub/control-contracts | dashboard | port        | Frontend |
| control/ui/src/lib/handle-server-error.ts              | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/lib/operations-display.ts               | code | -           | @hub/control-ui → @hub/control-contracts | dashboard | port        | Frontend |
| control/ui/src/lib/provider-quotas.ts                  | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/lib/service-catalog.ts                  | code | -           | @hub/control-ui → @hub/control-contracts | dashboard | port        | Frontend |
| control/ui/src/lib/show-submitted-data.tsx             | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/lib/tanstack-router.tsx                 | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/lib/utils.ts                            | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/styles/index.css                        | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/styles/theme.css                        | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |
| control/ui/src/tanstack-table.d.ts                     | code | -           | @hub/control-ui                          | dashboard | port        | Frontend |

### UI · shared components (24 paths)

| path                                                                     | kind | entry point | workspace dependency | consumer             | disposition | owner    |
| ------------------------------------------------------------------------ | ---- | ----------- | -------------------- | -------------------- | ----------- | -------- |
| control/ui/src/components/api-state.tsx                                  | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/config-drawer.tsx                              | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/config-sections.tsx                            | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/confirm-dialog.tsx                             | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/control-page.tsx                               | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/copy-value.tsx                                 | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/data-table/columns.ts                          | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/data-table/data-table-header.tsx               | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/data-table/data-table.tsx                      | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/data-table/features.ts                         | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/data-table/sort-icon.tsx                       | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/data-table/sort-params.test.ts                 | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/data-table/sort-params.ts                      | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/data-table/types.ts                            | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/data-table/use-responsive-column-visibility.ts | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/data-table/variants.ts                         | code | -           | @hub/control-ui      | dashboard tables     | port        | Frontend |
| control/ui/src/components/provider-logo.tsx                              | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/query-redirect.tsx                             | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/quota-bar.tsx                                  | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/quota-distribution.tsx                         | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/scope-select.tsx                               | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/skip-to-main.tsx                               | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/status-pill.tsx                                | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/theme-switch.tsx                               | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |

### UI · shell and layout (13 paths)

| path                                                      | kind | entry point | workspace dependency | consumer        | disposition | owner    |
| --------------------------------------------------------- | ---- | ----------- | -------------------- | --------------- | ----------- | -------- |
| control/ui/src/components/layout/app-identity.tsx         | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/app-sidebar.tsx          | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/app-title.tsx            | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/authenticated-layout.tsx | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/data/sidebar-data.ts     | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/header.tsx               | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/main.tsx                 | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/nav-group.tsx            | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/nav-user.tsx             | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/sidebar-navigation.tsx   | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/team-switcher.tsx        | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/top-nav.tsx              | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |
| control/ui/src/components/layout/types.ts                 | code | -           | @hub/control-ui      | dashboard shell | replace     | Frontend |

### UI · UI kit (30 paths)

| path                                           | kind | entry point | workspace dependency | consumer             | disposition | owner    |
| ---------------------------------------------- | ---- | ----------- | -------------------- | -------------------- | ----------- | -------- |
| control/ui/src/components/ui/alert-dialog.tsx  | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/alert.tsx         | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/avatar.tsx        | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/badge.tsx         | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/button.tsx        | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/calendar.tsx      | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/card.tsx          | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/checkbox.tsx      | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/collapsible.tsx   | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/command.tsx       | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/dialog.tsx        | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/dropdown-menu.tsx | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/form.tsx          | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/input-otp.tsx     | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/input.tsx         | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/label.tsx         | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/popover.tsx       | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/radio-group.tsx   | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/scroll-area.tsx   | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/select.tsx        | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/separator.tsx     | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/sheet.tsx         | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/sidebar.tsx       | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/skeleton.tsx      | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/sonner.tsx        | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/switch.tsx        | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/table.tsx         | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/tabs.tsx          | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/textarea.tsx      | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |
| control/ui/src/components/ui/tooltip.tsx       | code | -           | @hub/control-ui      | dashboard components | port        | Frontend |

### UI · features (104 paths)

| path                                                                          | kind | entry point | workspace dependency                     | consumer                       | disposition | owner    |
| ----------------------------------------------------------------------------- | ---- | ----------- | ---------------------------------------- | ------------------------------ | ----------- | -------- |
| control/ui/src/features/access-keys/api.ts                                    | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/flow-activity.tsx                         | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/gateway-accounts.tsx                      | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/index.tsx                                 | code | -           | @hub/control-ui                          | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/issuance-review.tsx                       | code | -           | @hub/control-ui                          | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/issuance.tsx                              | code | -           | @hub/control-ui                          | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/issue-key-form.tsx                        | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/issued-key.tsx                            | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/key-details.tsx                           | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/key-display.tsx                           | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/key-flow-catalog.tsx                      | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/key-list.tsx                              | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/key-settings-fields.tsx                   | code | -           | @hub/control-ui                          | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/legacy-redirect.tsx                       | code | -           | @hub/control-ui                          | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/manage-key-dialog.tsx                     | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/r2-key-fields.tsx                         | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/access-keys/run-history.tsx                           | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: access-keys | port        | Frontend |
| control/ui/src/features/analytics/headroom-chart.tsx                          | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/headroom-plot.tsx                           | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/index.tsx                                   | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/range.ts                                    | code | -           | @hub/control-ui                          | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/redirect-target.test.ts                     | code | -           | @hub/control-ui                          | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/redirect-target.ts                          | code | -           | @hub/control-ui                          | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/redirects.tsx                               | code | -           | @hub/control-ui                          | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/scope-coverage-model.ts                     | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/scope-coverage.tsx                          | code | -           | @hub/control-ui                          | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/scope-row.tsx                               | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/summary.tsx                                 | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/analytics/toolbar.tsx                                 | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: analytics   | port        | Frontend |
| control/ui/src/features/connections/account-detail.tsx                        | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/account-section.tsx                       | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/activity.tsx                              | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/api.ts                                    | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/credential-check.tsx                      | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/credential-editor.tsx                     | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/credential-fields.tsx                     | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/index.tsx                                 | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/legacy-redirect.tsx                       | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/model.ts                                  | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/overview.tsx                              | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/account-card.tsx                | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/accounts-tab.tsx                | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/cloudflare-connection.tsx       | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/cloudflare-coverage.ts          | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/cloudflare-service-checks.tsx   | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/connect-account.tsx             | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/data.ts                         | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/detail-profile.ts               | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/detail.tsx                      | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/index.tsx                       | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/oracle-cloud-connect.tsx        | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/oracle-cloud-defaults.tsx       | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/oracle-cloud-publish.tsx        | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/oracle-cloud-service-fields.tsx | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/path.ts                         | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/provider-columns.tsx            | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/provider-heading.tsx            | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/quota-section.tsx               | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/service-inventory-preview.tsx   | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services-tab.tsx                | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services/connect-banner.tsx     | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services/filters.ts             | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services/index.tsx              | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services/model.test.ts          | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services/model.ts               | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services/service-cards.tsx      | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services/service-detail.tsx     | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services/service-table.tsx      | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/services/toolbar.tsx            | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/summary.tsx                     | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/providers/verify-access.tsx               | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/time.ts                                   | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/connections/unavailable-services.tsx                  | code | -           | @hub/control-ui                          | dashboard feature: connections | port        | Frontend |
| control/ui/src/features/dashboard/attention-model.ts                          | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/dashboard/components/attention.tsx                    | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/dashboard/components/recent-decisions.tsx             | code | -           | @hub/control-ui                          | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/dashboard/components/resource-note.tsx                | code | -           | @hub/control-ui                          | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/dashboard/components/service-cells.tsx                | code | -           | @hub/control-ui                          | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/dashboard/components/services-table.tsx               | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/dashboard/components/setup-panel.tsx                  | code | -           | @hub/control-ui                          | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/dashboard/components/status-strip.tsx                 | code | -           | @hub/control-ui                          | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/dashboard/index.tsx                                   | code | -           | @hub/control-ui                          | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/dashboard/model.ts                                    | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: dashboard   | port        | Frontend |
| control/ui/src/features/errors/general-error.tsx                              | code | -           | @hub/control-ui                          | dashboard feature: errors      | port        | Frontend |
| control/ui/src/features/errors/not-found-error.tsx                            | code | -           | @hub/control-ui                          | dashboard feature: errors      | port        | Frontend |
| control/ui/src/features/inventory/index.tsx                                   | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: inventory   | port        | Frontend |
| control/ui/src/features/inventory/inventory-detail.tsx                        | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: inventory   | port        | Frontend |
| control/ui/src/features/inventory/inventory-scope.tsx                         | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: inventory   | port        | Frontend |
| control/ui/src/features/inventory/r2-bucket-sections.tsx                      | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: inventory   | port        | Frontend |
| control/ui/src/features/mcp-access/index.tsx                                  | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: mcp-access  | port        | Frontend |
| control/ui/src/features/proxy/proxy-status-card.tsx                           | code | -           | @hub/control-ui                          | dashboard feature: proxy       | port        | Frontend |
| control/ui/src/features/proxy/proxy-status.ts                                 | code | -           | @hub/control-ui                          | dashboard feature: proxy       | port        | Frontend |
| control/ui/src/features/quotas/index.tsx                                      | code | -           | @hub/control-ui                          | dashboard feature: quotas      | port        | Frontend |
| control/ui/src/features/quotas/model.test.ts                                  | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: quotas      | port        | Frontend |
| control/ui/src/features/quotas/model.ts                                       | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: quotas      | port        | Frontend |
| control/ui/src/features/quotas/quota-card.tsx                                 | code | -           | @hub/control-ui                          | dashboard feature: quotas      | port        | Frontend |
| control/ui/src/features/quotas/quota-cells.tsx                                | code | -           | @hub/control-ui                          | dashboard feature: quotas      | port        | Frontend |
| control/ui/src/features/quotas/quota-columns.tsx                              | code | -           | @hub/control-ui                          | dashboard feature: quotas      | port        | Frontend |
| control/ui/src/features/settings/appearance/appearance-form.tsx               | code | -           | @hub/control-ui                          | dashboard feature: settings    | port        | Frontend |
| control/ui/src/features/settings/appearance/index.tsx                         | code | -           | @hub/control-ui                          | dashboard feature: settings    | port        | Frontend |
| control/ui/src/features/settings/components/content-section.tsx               | code | -           | @hub/control-ui                          | dashboard feature: settings    | port        | Frontend |
| control/ui/src/features/settings/control/index.tsx                            | code | -           | @hub/control-ui                          | dashboard feature: settings    | port        | Frontend |
| control/ui/src/features/settings/index.tsx                                    | code | -           | @hub/control-ui                          | dashboard feature: settings    | port        | Frontend |
| control/ui/src/features/system/index.tsx                                      | code | -           | @hub/control-ui → @hub/control-contracts | dashboard feature: system      | port        | Frontend |

## Open questions

1. The plan baseline `916c3e3c` is not in the local Hub clone. Confirm that `scripts/migration/wave0-plan-baseline.txt` (651 paths from the GitHub trees API) is the accepted drift reference.
2. The eight drift paths come from #203 and cover Oracle Cloud. Confirm their scope with the Oracle Cloud provider work before Wave 3.
3. `control/state` is tracked under `control/` but has no `package.json`, so it is not a Bun workspace package. Confirm whether the archived D1 migrations stay under `db/import` through Wave 7 or move to `docs/archive` earlier.
4. The Hub working tree has uncommitted Oracle Cloud infra edits outside Control. They do not change this baseline, but a release SHA must be taken after they settle.
5. UI route files and the layout shell are marked replace because the target redesigns layout. Confirm that this keeps the visual and behavior contract of the feature components that are marked port.
6. MCP remote OAuth and the TCP proxy are marked port. Confirm which team owns each after extraction (API/data and Platform are the assumed owners).
7. `control/docs/access-flows` is marked policy runtime, not docs. Confirm that the runtime policy files move to `config/access-flows/` with their schemas as the plan describes.
