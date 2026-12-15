# Wave 0.2 - Provider x Service x operation matrix

Baseline inventory of every Provider surface at the pinned Hub SHA: what the code implements, what the test environment actually exercises, and what the target policy asks for.

## Baseline

| Field | Value |
| --- | --- |
| Ticket | The-Resonance-Team/ostia#3 (Wave 0.2, map #1) |
| Owner | API/data |
| Written | 2026-12-16 |
| Source repository | xirothedev/hub |
| Source checkout | /home/xiro/workspace/hub |
| Source plan | docs/specs/provider-first-saas-rewrite.md (Wave 0, item 0.2) |
| Baseline SHA | c73fb6313f0037290c0f4356d7d383545aa036d6 |
| Baseline date | 2026-12-16T00:55:23+07:00 |
| Baseline subject | chore(openbot): back up the global skills and refresh the ai-job-search sync (#204) |
| Companion manifest | docs/migration/wave0/01-baseline-manifest.md (659 paths, dispositions reused here) |
| Target policy | ADR 0016, control/docs/access-flows/catalog.yaml, control/docs/access-flows/policies.yaml (revision 2) |
| Providers in scope | 17 |
| Reproduce | see Reproduce at the end |

All evidence paths are relative to the Hub checkout at the baseline SHA. Dispositions and owners reuse the 659-path categorization of the Wave 0.1 manifest instead of redoing it: a row takes the disposition of its primary code path.

## How to read this document

### The three states

| State | Meaning | Sources |
| --- | --- | --- |
| Code baseline | What the pinned Hub code registers, renders and enforces right now. | control/api/src, control/mcp/src, control/proxy/src, control/state |
| Test environment | What the automated suites actually exercise, with which doubles. | control/api/src/**/*.spec.ts, control/api/test, control/proxy/test, control/mcp/test |
| Target policy | What the migrated product should enforce after cutover. | ADR 0016, catalog.yaml, policies.yaml |

A row's evidence path shows which state it comes from: adapter and controller paths are code baseline; catalog.yaml and policies.yaml are target policy; the test column shows what the test environment covers.

### Status vocabulary

| Status | Meaning in this matrix |
| --- | --- |
| config-only | The Provider and Capability are registered from Credentials only (inventorySource: configuration); no Provider API call. |
| live read | A read-only Provider call: resource inventory, search, documentation search, or a cache read. |
| verify | The read-only access check behind POST /credentials-check and POST /credential-verifications. |
| write | An Act depth that sends or changes something (email, KV put/delete, Redis set/delete, inference). |
| provision | A Provision depth that creates or destroys a resource. |
| grant | Key or authorization issuance, rotation or revocation (R2 native key, gateway key, MCP OAuth grant, AI inference key). |
| collector | A quota collector that measures a Provider allowance. |

### Test verdicts

| Verdict | Meaning |
| --- | --- |
| unit | An adapter spec against a stub fetch, or a registry spec. |
| contract | A contract spec against a fake server or emulator (control/api/test/contract). |
| e2e | An application e2e suite (control/api/test/*.e2e-spec.ts). |
| policy | The flow catalog/policy e2e (control/api/test/flow-policy.e2e-spec.ts). |
| generic | Only the shared credential-adapter registration spec covers the pair. |
| none | No test; the row is in the review queue with a reason. |

### Disposition and owner

port, replace, retire and archive come from the Wave 0.1 manifest. Owners are the manifest owners: API/data, Frontend, QA, Platform, Docs, Product.

## Three-state comparison

### Code baseline (pinned SHA)

- Provider registry: 17 Providers, 10 Capabilities, 46 Provider x Capability pairs (control/api/src/providers/provider-catalog.ts).
- Capability adapters: 39 Provider-specific inventory adapters, plus 3 notification adapters and 4 Credential-only pairs (cloudflare monitoring, vercel notifications, vercel monitoring, firecrawl ai).
- Act depths on 8 Provider x Capability pairs, 12 operations: Cloudflare KV put/get/delete, Upstash Redis set/get/delete, Workers AI infer, Context7 documentation search, Firecrawl web search, and email send through Cloudflare Email, OCI ONS and Resend.
- Provision depths, 7 kinds: Cloudflare D1 database, R2 bucket, KV namespace and Queue; Supabase Storage bucket; OCI NoSQL table and Object Storage bucket.
- Dedicated verifyAccess: GitHub Actions only; every other remote adapter is verified by running its read-only inventory.
- Quota collectors: 4 (Context7 ai, Firecrawl search, Resend notifications, Upstash cache).
- Grants: native R2 keys, gateway keys for Web Search and Documentation Search, MCP OAuth grants. AI inference is catalogued but disabled and has no handler.
- Data plane: a separate Bun TCP relay for MySQL (control/proxy), never on Vercel.

### Test environment

Contract suites (14 Providers): cloudflare (D1 create to inventory to destroy only), context7, firecrawl, github, grafana-cloud, mongodb-atlas, neon, oracle-cloud (storage, compute, network, database, monitoring and ONS), resend (send only), sentry, supabase (database, storage, functions), turso, upstash (Redis, QStash, Redis act), vercel.

No contract suite for aws, google-cloud or azure: their three inventory adapters are covered only by control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts.

Doubles: in-process fake servers for cloudflare, context7, firecrawl, grafana-cloud, neon, oracle-cloud, sentry, supabase, turso and upstash (control/api/test/support/fakes); the emulate-server for github, mongoatlas, resend and vercel. Unit adapter specs use stub fetches. The e2e suites boot the real Nest app with temp data directories and replace Providers with fakes.

Not exercised by the test environment: live Provider Credentials, Cloudflare services other than D1 in contract tests (R2, KV, Queues, Workers, Vectorize, Workers AI, zones, email), R2 token issue/rotate/revoke over HTTP, Supabase and OCI bucket provisioning, Resend domain inventory, the AWS/Google/Azure adapters against a Provider-shaped emulator, and the Docker MySQL proxy integration when Docker is absent (control/proxy/test/mysql.integration.test.ts is skipped).

### Target policy

ADR 0016 replaces Unified Search with a versioned access catalog: single-account Direct, balanced Direct, AI Inference and MCP authorization, each bounded by Provider, service, operation and approved account scope. Disabled and retired Flows have explicit lifecycle effects, and retired IDs stay reserved.

- catalog.yaml (schemaVersion 1) covers 63 services across all 17 Providers. It defines three profiles (single-native, single-control, balanced-control) and two other Flows (mcp.remote-oauth, ai.inference).
- policies.yaml (revision 2) defaults every Flow to disabled and every provisioning path to disabled.
- Enabled: cloudflare.r2.single-native (existing-bucket only; new-bucket disabled), firecrawl.search.balanced-control, context7.documentation.balanced-control, mcp.remote-oauth.
- Disabled with a reason: resend.email.balanced-control, ai.inference, and every provisioning path.
- Retired: none yet.

Only 3 direct bindings have executable handlers in the baseline (r2, search, documentation) plus MCP; every other catalog Flow is defined but disabled. The delta between target and code is therefore mostly handler work, not policy work.

### Provider-by-Provider state

Target services are the catalog service IDs; * marks a Flow enabled by policies revision 2.

| Provider | Capabilities | Baseline handlers | Test coverage | Target services (catalog; * enabled) |
| --- | --- | --- | --- | --- |
| cloudflare | 10 | inventory all 10 (9 specific + 1 configuration); act cache, ai; provision D1, R2, KV, Queues; R2 native grant | contract D1 only; unit for most adapters; Vectorize inventory untested | r2*, d1, workers-kv, queues, workers, dns-cdn, email-routing, workers-logs, workers-ai, vectorize |
| oracle-cloud | 6 | inventory all 6; ONS send; provision NoSQL table, Object Storage bucket | contract all served capabilities; unit for every adapter | notifications, network, autonomous-database, mysql, nosql, object-storage, block-storage, compute, monitoring |
| vercel | 3 | inventory deployments; configuration only for notifications and observability | contract deployments; no adapter test for the two configuration pairs | deployments, notifications, observability |
| firecrawl | 2 | inventory + act + collector for search; configuration only for agent | contract search; collector unit; no agent adapter test | search*, agent |
| context7 | 1 | inventory, act and collector for documentation | contract inventory; act unit; collector through provider-allowances | documentation* |
| neon | 1 | inventory | contract inventory | postgres |
| supabase | 3 | inventory database, storage, edge functions; provision storage bucket | contract for the three inventories; provision untested | postgres, storage, edge-functions |
| turso | 1 | inventory | contract inventory; headroom min across organizations | database |
| upstash | 3 | inventory redis, qstash, vector; act redis; collector bandwidth | contract redis, qstash and redis act; vector inventory untested | redis, qstash, vector |
| resend | 1 | send, domain inventory, collector | contract send; collector through provider-allowances; domain inventory untested | email |
| aws | 3 | inventory via Cloud Control for compute, storage, database | unit only (cloud-inventory.spec); no contract test | ec2, lambda, s3, ebs, rds, dynamodb |
| google-cloud | 6 | inventory via Cloud Asset for compute, storage, database, queue, ai, monitoring | unit only (cloud-inventory.spec); no contract test | compute-engine, cloud-run, cloud-functions, cloud-storage, persistent-disk, cloud-sql, firestore, spanner, pubsub, cloud-tasks, vertex-ai, cloud-monitoring, cloud-logging |
| azure | 2 | inventory via ARM for compute and ai | unit only (cloud-inventory.spec); no contract test | app-service, functions, virtual-machines, container-apps, openai, ai-services |
| github | 1 | inventory workflows; dedicated verifyAccess | contract repository scoping; adapter spec | actions |
| grafana-cloud | 1 | inventory stacks | contract inventory | stacks |
| mongodb-atlas | 1 | inventory clusters | contract inventory; Digest covered by unit fake | database |
| sentry | 1 | inventory projects | contract inventory with Link pagination | projects |

## Matrix

One row per operation at the baseline. The operation names the depth and the resource or action; bracketed lists are the resource kinds or actions one adapter serves.

### cloudflare

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cloudflare | d1 | inventory: d1-database | live read | control/api/src/capabilities/database/cloudflare-d1.adapter.ts / control/api/src/capabilities/database/cloudflare-d1.adapter.spec.ts; control/api/test/contract/cloudflare.contract.spec.ts | 401/403 as ProviderHttpError; page loop stops on empty page or total_pages | https://api.cloudflare.com/client/v4/accounts/{account}/d1/database | GET /inventory; contract D1 cycle | port | API/data | unit+contract |
| cloudflare | d1 | provision: d1-database (create, destroy) | provision | control/api/src/capabilities/provision/cloudflare-d1.adapter.ts / control/api/src/capabilities/provision/cloudflare-d1.adapter.spec.ts; control/api/test/contract/cloudflare.contract.spec.ts | Wrong kind refused by name; Provider envelope errors keep their status | https://api.cloudflare.com/client/v4/accounts/{account}/d1/database | POST /provision; contract D1 cycle | port | API/data | unit+contract |
| cloudflare | workers-kv | inventory: kv-namespace | live read | control/api/src/capabilities/cache/cloudflare-kv.adapter.ts / control/api/src/capabilities/cache/cloudflare-kv.adapter.spec.ts | 401/403; page loop stops at total_count | https://api.cloudflare.com/client/v4/accounts/{account}/storage/kv/namespaces | GET /inventory | port | API/data | unit |
| cloudflare | workers-kv | act: put-entry | write | control/api/src/capabilities/cache/cloudflare-kv.adapter.ts / control/api/src/capabilities/cache/cloudflare-kv.adapter.spec.ts | Needs namespaceId, key and value; path escape rejected; 401/403 | .../kv/namespaces/{namespace}/values/{key} | POST /act | port | API/data | unit |
| cloudflare | workers-kv | act: get-entry | live read | control/api/src/capabilities/cache/cloudflare-kv.adapter.ts / control/api/src/capabilities/cache/cloudflare-kv.adapter.spec.ts | Raw value returned as-is; path escape rejected | .../kv/namespaces/{namespace}/values/{key} | POST /act | port | API/data | unit |
| cloudflare | workers-kv | act: delete-entry | write | control/api/src/capabilities/cache/cloudflare-kv.adapter.ts / control/api/src/capabilities/cache/cloudflare-kv.adapter.spec.ts | Needs namespaceId and key; 401/403 | .../kv/namespaces/{namespace}/values/{key} | POST /act | port | API/data | unit |
| cloudflare | workers-kv | provision: kv-namespace (create, destroy) | provision | control/api/src/capabilities/provision/cloudflare-kv.adapter.ts / control/api/src/capabilities/provision/cloudflare-kv.adapter.spec.ts | Wrong kind refused by name; id required for destroy | https://api.cloudflare.com/client/v4/accounts/{account}/storage/kv/namespaces | POST /provision | port | API/data | unit |
| cloudflare | queues | inventory: queue | live read | control/api/src/capabilities/queue/cloudflare-queues.adapter.ts / control/api/src/capabilities/queue/cloudflare-queues.adapter.spec.ts | 401/403; page loop stops at total_pages | https://api.cloudflare.com/client/v4/accounts/{account}/queues | GET /inventory | port | API/data | unit |
| cloudflare | queues | provision: queue (create, destroy) | provision | control/api/src/capabilities/provision/cloudflare-queues.adapter.ts / control/api/src/capabilities/provision/cloudflare-queues.adapter.spec.ts | Wrong kind refused by name; id required for destroy | https://api.cloudflare.com/client/v4/accounts/{account}/queues | POST /provision | port | API/data | unit |
| cloudflare | workers | inventory: worker-script | live read | control/api/src/capabilities/compute/cloudflare-workers.adapter.ts / control/api/src/capabilities/compute/cloudflare-workers.adapter.spec.ts | 401/403; whole collection in one request | https://api.cloudflare.com/client/v4/accounts/{account}/workers/scripts | GET /inventory | port | API/data | unit |
| cloudflare | workers-ai | inventory: workers-ai-model | live read | control/api/src/capabilities/ai/cloudflare-workers-ai.adapter.ts / control/api/src/capabilities/ai/cloudflare-workers-ai.adapter.spec.ts | 401/403; page loop stops at total_pages | https://api.cloudflare.com/client/v4/accounts/{account}/ai/models/search | GET /inventory | port | API/data | unit |
| cloudflare | workers-ai | act: infer | write | control/api/src/capabilities/ai/cloudflare-workers-ai.adapter.ts / control/api/src/capabilities/ai/cloudflare-workers-ai.adapter.spec.ts | Needs a prompt; model path segment encoded; missing response text is an error | https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model} | POST /act | port | API/data | unit |
| cloudflare | vectorize | inventory: vectorize-index | live read | control/api/src/capabilities/search/cloudflare-vectorize.adapter.ts / - | 401/403; no pagination | https://api.cloudflare.com/client/v4/accounts/{account}/vectorize/v2/indexes | GET /inventory | port | API/data | none |
| cloudflare | r2 | inventory: r2-bucket [default, eu, us, fedramp] | live read | control/api/src/capabilities/storage/cloudflare-r2.adapter.ts / control/api/src/capabilities/storage/cloudflare-r2.adapter.spec.ts | Per-jurisdiction failures become warnings when another answered; cursor loop guard | https://api.cloudflare.com/client/v4/accounts/{account}/r2/buckets | GET /inventory?includeRegions | port | API/data | unit |
| cloudflare | r2 | provision: r2-bucket (create, destroy) | provision | control/api/src/capabilities/provision/cloudflare-r2.adapter.ts / control/api/src/capabilities/provision/cloudflare-r2.adapter.spec.ts | Jurisdiction, storage class and location validated; bucket must be empty to destroy | https://api.cloudflare.com/client/v4/accounts/{account}/r2/buckets | POST /provision | port | API/data | unit |
| cloudflare | r2 | grant: verify-bucket + bucket details | grant | control/api/src/access-keys/r2-access.ts / control/api/src/access-keys/r2-access.spec.ts (partial); control/api/test/flows.e2e-spec.ts | BadGateway when the bucket cannot be read in the selected jurisdiction; account must match | https://api.cloudflare.com/client/v4/accounts/{account}/r2/buckets/{bucket} | GET /inventory/r2-details; POST /access-keys | replace | API/data | e2e |
| cloudflare | r2 | grant: issue-key | grant | control/api/src/access-keys/r2-access.ts / control/api/src/access-keys/r2-access.spec.ts (partial); control/api/test/flows.e2e-spec.ts | BadGateway when the permission group or token creation fails; S3 secret is SHA-256 of the token value | Cloudflare account tokens; S3 https://{accountId}.r2.cloudflarestorage.com | POST /access-keys | replace | API/data | e2e |
| cloudflare | r2 | grant: rotate-key | grant | control/api/src/access-keys/r2-access.ts / control/api/src/access-keys/r2-access.spec.ts (partial); control/api/test/flows.e2e-spec.ts | BadGateway when Cloudflare does not confirm rotation; successor delivered before old revocation | PUT /accounts/{account}/tokens/{id}/value | POST /access-keys/:id/rotate | replace | API/data | e2e |
| cloudflare | r2 | grant: revoke-key | grant | control/api/src/access-keys/r2-access.ts / control/api/src/access-keys/r2-access.spec.ts (partial); control/api/test/flows.e2e-spec.ts | 404 accepted only when every token candidate answered 404; otherwise BadGateway | DELETE /accounts/{account}/tokens/{id} | DELETE /access-keys/:id | replace | API/data | e2e |
| cloudflare | dns-cdn | inventory: dns-zone | live read | control/api/src/capabilities/network/cloudflare-zones.adapter.ts / control/api/src/capabilities/network/cloudflare-zones.adapter.spec.ts | Multi-token union keeps the highest-ranked duplicate; all rejected throws the first error | https://api.cloudflare.com/client/v4/zones | GET /inventory | port | API/data | unit |
| cloudflare | email-routing | act: send-email | write | control/api/src/notifications/cloudflare-email.adapter.ts / control/api/src/notifications/cloudflare-email.adapter.spec.ts | Endpoint and envelope have no defaults; hosted origin allowlist; a Worker answer without an id is an error | Operator-configured Cloudflare Email Worker HTTPS endpoint | POST /notify | port | API/data | unit |
| cloudflare | email-routing | inventory: email-configuration | config-only | control/api/src/notifications/cloudflare-email.adapter.ts / control/api/src/providers/capability-adapters.provider.spec.ts | No remote inventory; configuration source only | n/a | GET /inventory | port | API/data | generic |
| cloudflare | workers-logs | inventory: credential-configuration | config-only | control/api/src/credentials/credential-capability.adapter.ts / control/api/src/providers/capability-adapters.provider.spec.ts | No adapter; lists the credential field only and headroom unknown | n/a | GET /inventory | replace | API/data | generic |
| cloudflare | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 recorded as rejected; IP allowlist 403 named; 12 s timeout as unavailable; 60 s manual cooldown | POST /credentials-check; POST /credential-verifications | routing e2e | port | API/data | e2e |

### oracle-cloud

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| oracle-cloud | notifications | inventory: notification-topic | live read | control/api/src/notifications/oci-ons.adapter.ts / control/api/src/notifications/oci-ons.adapter.spec.ts; control/api/test/contract/oracle-cloud.contract.spec.ts | Invalid OCI region; topic id mismatch | https://notification.{region}.oci.oraclecloud.com/20181201/topics/{topicId} | GET /inventory | port | API/data | unit+contract |
| oracle-cloud | notifications | act: publish-message | write | control/api/src/notifications/oci-ons.adapter.ts / control/api/src/notifications/oci-ons.adapter.spec.ts; control/api/test/contract/oracle-cloud.contract.spec.ts | 429 kept for quota; answer without messageId is an error; topic change requires reload | https://notification.{region}.oci.oraclecloud.com/20181201/topics/{topicId}/messages | POST /notify | port | API/data | unit+contract |
| oracle-cloud | network | inventory: vcn, load-balancer, network-load-balancer, ipsec-connection, bastion | live read | control/api/src/capabilities/network/oracle-cloud-vcn.adapter.ts / control/api/src/capabilities/network/oracle-cloud-vcn.adapter.spec.ts; control/api/test/contract/oracle-cloud.contract.spec.ts | opc-next-page loop guard; 401 NotAuthenticated; region validated as a host when hosted | iaas, network-load-balancer-api and bastion hosts in {region} | GET /inventory | port | API/data | unit+contract |
| oracle-cloud | database | inventory: autonomous-database, mysql-db-system, nosql-table | live read | control/api/src/capabilities/database/oracle-cloud-databases.adapter.ts / control/api/src/capabilities/database/oracle-cloud-databases.adapter.spec.ts; control/api/test/contract/oracle-cloud.contract.spec.ts | opc-next-page loop guard; NoSQL items wrapped; 401 NotAuthenticated | database, mysql and nosql hosts in {region} | GET /inventory | port | API/data | unit+contract |
| oracle-cloud | database | provision: nosql-table (create, destroy) | provision | control/api/src/capabilities/database/oracle-cloud-databases.adapter.ts / control/api/src/capabilities/database/oracle-cloud-databases.adapter.spec.ts | Work request FAILED/CANCELED surfaces its errors; unknown status or 120 s timeout fails; table name restricted | https://nosql.{region}.oci.oraclecloud.com/20190828/tables | POST /provision | port | API/data | unit |
| oracle-cloud | object-storage | inventory: object-storage-bucket, volume, boot-volume, volume-backup, boot-volume-backup | live read | control/api/src/capabilities/storage/oracle-cloud-buckets.adapter.ts / control/api/src/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts; control/api/test/contract/oracle-cloud.contract.spec.ts | opc-next-page loop guard; denied block lists become warnings; invalid region | https://objectstorage.{region}.oraclecloud.com and https://iaas.{region}.oraclecloud.com | GET /inventory | port | API/data | unit+contract |
| oracle-cloud | object-storage | provision: object-storage-bucket (create, destroy) | provision | control/api/src/capabilities/storage/oracle-cloud-buckets.adapter.ts / - | Create must confirm the named bucket; delete checks compartment and ETag ownership first | https://objectstorage.{region}.oraclecloud.com/n/{namespace}/b | POST /provision | port | API/data | none |
| oracle-cloud | compute | inventory: compute-instance | live read | control/api/src/capabilities/compute/oracle-cloud-instances.adapter.ts / control/api/src/capabilities/compute/oracle-cloud-instances.adapter.spec.ts; control/api/test/contract/oracle-cloud.contract.spec.ts | opc-next-page loop guard; 401 NotAuthenticated | https://iaas.{region}.oraclecloud.com/20160918/instances | GET /inventory | port | API/data | unit+contract |
| oracle-cloud | monitoring | inventory: alarm, log-group, apm-domain, dashboard-group, dashboard, cost | live read | control/api/src/capabilities/monitoring/oracle-cloud-alarms.adapter.ts; control/api/src/capabilities/monitoring/oracle-cloud-costs.ts / control/api/src/capabilities/monitoring/oracle-cloud-alarms.adapter.spec.ts; control/api/src/capabilities/monitoring/oracle-cloud-costs.spec.ts; control/api/test/contract/oracle-cloud.contract.spec.ts | opc-next-page loop guard; billing failure becomes a warning; some lists return {items} | telemetry, logging, apm-cp, dashboard and usageapi hosts in {region} | GET /inventory | port | API/data | unit+contract |
| oracle-cloud | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### vercel

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| vercel | deployments | inventory: vercel-deployment | live read | control/api/src/capabilities/compute/vercel-deployments.adapter.ts / control/api/src/capabilities/compute/vercel-deployments.adapter.spec.ts; control/api/test/contract/vercel.contract.spec.ts | pagination.next timestamp loop guard; 401/403 | https://api.vercel.com/v7/deployments | GET /inventory | port | API/data | unit+contract |
| vercel | notifications | inventory: credential-configuration | config-only | control/api/src/credentials/credential-capability.adapter.ts / control/api/src/providers/capability-adapters.provider.spec.ts | No notification adapter registered; configuration only | n/a | GET /inventory | replace | API/data | generic |
| vercel | observability | inventory: credential-configuration | config-only | control/api/src/credentials/credential-capability.adapter.ts / control/api/src/providers/capability-adapters.provider.spec.ts | No monitoring adapter registered; configuration only | n/a | GET /inventory | replace | API/data | generic |
| vercel | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### firecrawl

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| firecrawl | search | inventory: team-credit-usage | live read | control/api/src/capabilities/search/firecrawl-search.adapter.ts / control/api/src/capabilities/search/firecrawl-search.adapter.spec.ts; control/api/test/contract/firecrawl.contract.spec.ts | success:false with 200 is an error; no credit info is an error | https://api.firecrawl.dev/v2/team/credit-usage | GET /inventory | port | API/data | unit+contract |
| firecrawl | search | act: search-web | live read | control/api/src/capabilities/search/firecrawl-search.adapter.ts / control/api/test/contract/firecrawl.contract.spec.ts | Non-empty query; limit 1-100; 401/403 | https://api.firecrawl.dev/v2/search | POST /act; POST /gateway/search | port | API/data | contract |
| firecrawl | search | collector: credits | collector | control/api/src/quotas/collectors/firecrawl.collector.ts / control/api/src/quotas/collectors/firecrawl.collector.spec.ts | Unverified plan, stale or oversized billing window returns undefined (fail closed) | https://api.firecrawl.dev/v2/team/credit-usage | quota refresh | port | API/data | unit |
| firecrawl | search | grant: issue/rotate/revoke gateway key | grant | control/api/src/access-keys/access-keys.controller.ts / control/api/test/flows.e2e-spec.ts; control/api/test/flow-policy.e2e-spec.ts | Flow must be enabled; approved accounts must be connected; key is bound to provider, service and operation | POST /access-keys; POST /access-keys/:id/rotate; DELETE /access-keys/:id | flows e2e; flow-policy e2e | port | API/data | e2e |
| firecrawl | agent | inventory: credential-configuration | config-only | control/api/src/credentials/credential-capability.adapter.ts / control/api/src/providers/capability-adapters.provider.spec.ts | No agent adapter; configuration only | n/a | GET /inventory | replace | API/data | generic |
| firecrawl | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### context7

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| context7 | documentation | inventory: teamspaces + usage headroom | live read | control/api/src/capabilities/ai/context7-ai.adapter.ts / control/api/src/capabilities/ai/context7-ai.adapter.spec.ts; control/api/test/contract/context7.contract.spec.ts | Failed usage call leaves headroom unknown; 401 | https://context7.com/api/v2/teamspaces; /v2/usage | GET /inventory | port | API/data | unit+contract |
| context7 | documentation | act: search-documentation | live read | control/api/src/capabilities/ai/context7-ai.adapter.ts / control/api/src/capabilities/ai/context7-ai.adapter.spec.ts | Query required, max 4096; 404 no_documentation_found is an empty result; redirect refused | https://context7.com/api/v3/search | POST /act; POST /gateway/documentation | port | API/data | unit |
| context7 | documentation | collector: requests | collector | control/api/src/quotas/collectors/context7.collector.ts / control/api/src/quotas/provider-allowances.spec.ts | Only free plan, 1000 requests and a live window verify; teamspace must be exactly one personal | https://context7.com/api/v2/usage; /v2/teamspaces | quota refresh | port | API/data | unit |
| context7 | documentation | grant: issue/rotate/revoke gateway key | grant | control/api/src/access-keys/access-keys.controller.ts / control/api/test/flows.e2e-spec.ts; control/api/test/flow-policy.e2e-spec.ts | Flow must be enabled; approved accounts must be connected; key is bound to provider, service and operation | POST /access-keys; POST /access-keys/:id/rotate; DELETE /access-keys/:id | flows e2e; flow-policy e2e | port | API/data | e2e |
| context7 | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### neon

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| neon | postgres | inventory: neon-project | live read | control/api/src/capabilities/database/neon.adapter.ts / control/api/src/capabilities/database/neon.adapter.spec.ts; control/api/test/contract/neon.contract.spec.ts | pagination.cursor loop guard; 401 | https://console.neon.tech/api/v2/projects | GET /inventory | port | API/data | unit+contract |
| neon | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### supabase

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| supabase | postgres | inventory: supabase-project | live read | control/api/src/capabilities/database/supabase.adapter.ts / control/api/src/capabilities/database/supabase.adapter.spec.ts; control/api/test/contract/supabase.contract.spec.ts | Configured project not visible is a 403; 401 | https://api.supabase.com/v1/projects | GET /inventory | port | API/data | unit+contract |
| supabase | storage | inventory: storage-bucket | live read | control/api/src/capabilities/storage/supabase-buckets.adapter.ts / control/api/src/capabilities/storage/supabase-buckets.adapter.spec.ts; control/api/test/contract/supabase.contract.spec.ts | 401; Provider error keeps its status | https://api.supabase.com/v1/projects/{ref}/storage/buckets | GET /inventory | port | API/data | unit+contract |
| supabase | storage | provision: storage-bucket (create, destroy) | provision | control/api/src/capabilities/storage/supabase-buckets.adapter.ts / - | Bucket name and project ref validated; service key required; 404 tolerated on destroy | https://{ref}.supabase.co/storage/v1/bucket | POST /provision | port | API/data | none |
| supabase | edge-functions | inventory: edge-function | live read | control/api/src/capabilities/compute/supabase-edge-functions.adapter.ts / control/api/src/capabilities/compute/supabase-edge-functions.adapter.spec.ts; control/api/test/contract/supabase.contract.spec.ts | 401; Provider error keeps its status | https://api.supabase.com/v1/projects/{ref}/functions | GET /inventory | port | API/data | unit+contract |
| supabase | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### turso

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| turso | database | inventory: turso-database across organizations | live read | control/api/src/capabilities/database/turso.adapter.ts / control/api/src/capabilities/database/turso.adapter.spec.ts; control/api/test/contract/turso.contract.spec.ts | Forbidden usage makes headroom unknown; min across organizations; 401 | https://api.turso.tech/v1/organizations/{slug}/databases | GET /inventory | port | API/data | unit+contract |
| turso | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### upstash

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| upstash | redis | inventory: redis-database | live read | control/api/src/capabilities/cache/upstash-redis.adapter.ts / control/api/src/capabilities/cache/upstash-redis.adapter.spec.ts; control/api/test/contract/upstash.contract.spec.ts | 401; Basic auth email:key | https://api.upstash.com/v2/redis/databases | GET /inventory | port | API/data | unit+contract |
| upstash | redis | act: set-entry | write | control/api/src/capabilities/cache/upstash-redis.adapter.ts / control/api/test/contract/upstash.contract.spec.ts | Endpoint must be Upstash; key and value required | https://{db}.upstash.io/set/{key} | POST /act | port | API/data | contract |
| upstash | redis | act: get-entry | live read | control/api/src/capabilities/cache/upstash-redis.adapter.ts / control/api/test/contract/upstash.contract.spec.ts | Endpoint must be Upstash; key required | https://{db}.upstash.io/get/{key} | POST /act | port | API/data | contract |
| upstash | redis | act: delete-entry | write | control/api/src/capabilities/cache/upstash-redis.adapter.ts / control/api/test/contract/upstash.contract.spec.ts | Endpoint must be Upstash; key required | https://{db}.upstash.io/del/{key} | POST /act | port | API/data | contract |
| upstash | redis | collector: bandwidth | collector | control/api/src/quotas/collectors/upstash.collector.ts / control/api/src/quotas/collectors/upstash.collector.spec.ts | Unreadable counter throws; paid-only account unverified; 10 GB per free database | https://api.upstash.com/v2/redis/stats/{id} | quota refresh | port | API/data | unit |
| upstash | qstash | inventory: qstash-user | live read | control/api/src/capabilities/queue/upstash-qstash.adapter.ts / control/api/src/capabilities/queue/upstash-qstash.adapter.spec.ts; control/api/test/contract/upstash.contract.spec.ts | 401; the Developer API exposes users, not queues | https://api.upstash.com/v2/qstash/users | GET /inventory | port | API/data | unit+contract |
| upstash | vector | inventory: upstash-vector-index | live read | control/api/src/capabilities/search/upstash-vector.adapter.ts / - | 401; no pagination | https://api.upstash.com/v2/vector/index | GET /inventory | port | API/data | none |
| upstash | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### resend

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| resend | email | act: send-email | write | control/api/src/notifications/resend.adapter.ts / control/api/src/notifications/resend.adapter.spec.ts; control/api/test/contract/resend.contract.spec.ts | 429 kept for quota; envelope fields required at send time; Provider message surfaced | https://api.resend.com/emails | POST /notify | port | API/data | unit+contract |
| resend | email | inventory: resend-domain | live read | control/api/src/notifications/resend.adapter.ts / - | redirect refused; 401; timeout 8 s | https://api.resend.com/domains | GET /inventory | port | API/data | none |
| resend | email | collector: email-daily + email-monthly | collector | control/api/src/quotas/collectors/resend.collector.ts / control/api/src/quotas/provider-allowances.spec.ts | Unverified limit or window returns undefined; daily 100, monthly 3000 | https://api.resend.com/usage | quota refresh | port | API/data | unit |
| resend | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### aws

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| aws | compute | inventory: ec2-instance, lambda-function | live read | control/api/src/capabilities/cloud-inventory/aws.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | Partial scope failures become warnings; all failed names 401/403; NextToken guard; SDK maxAttempts 2 | AWS Cloud Control ListResources in awsRegion | GET /inventory | port | API/data | unit |
| aws | storage | inventory: s3-bucket, ebs-volume | live read | control/api/src/capabilities/cloud-inventory/aws.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | Same scope warnings and 401/403 hint | AWS Cloud Control ListResources in awsRegion | GET /inventory | port | API/data | unit |
| aws | database | inventory: rds-instance, dynamodb-table | live read | control/api/src/capabilities/cloud-inventory/aws.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | Same scope warnings and 401/403 hint | AWS Cloud Control ListResources in awsRegion | GET /inventory | port | API/data | unit |
| aws | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### google-cloud

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| google-cloud | compute-engine | inventory: Instance, Service, Job, Function | live read | control/api/src/capabilities/cloud-inventory/google.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | Invalid service-account key or private key; 401/403; nextPageToken guard | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | unit |
| google-cloud | cloud-storage | inventory: Bucket, Disk | live read | control/api/src/capabilities/cloud-inventory/google.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | Same token and pagination errors | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | unit |
| google-cloud | cloud-sql | inventory: SQL Instance, Firestore Database, Spanner Instance | live read | control/api/src/capabilities/cloud-inventory/google.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | Same token and pagination errors | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | unit |
| google-cloud | pubsub | inventory: Topic, Subscription, Cloud Tasks Queue | live read | control/api/src/capabilities/cloud-inventory/google.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | Same token and pagination errors | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | unit |
| google-cloud | vertex-ai | inventory: Endpoint, Model, Index | live read | control/api/src/capabilities/cloud-inventory/google.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | Same token and pagination errors | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | unit |
| google-cloud | cloud-monitoring | inventory: AlertPolicy, Dashboard, UptimeCheck, LogBucket | live read | control/api/src/capabilities/cloud-inventory/google.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | Same token and pagination errors; LogBucket serves catalog cloud-logging | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | unit |
| google-cloud | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### azure

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| azure | app-service | inventory: web sites, server farms, virtual machines, container apps | live read | control/api/src/capabilities/cloud-inventory/azure.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | AAD auth failure named; nextLink origin and path check; 401/403 | https://management.azure.com/subscriptions/{subscription}/resources | GET /inventory | port | API/data | unit |
| azure | openai | inventory: cognitive services accounts, ML workspaces | live read | control/api/src/capabilities/cloud-inventory/azure.adapter.ts / control/api/src/capabilities/cloud-inventory/cloud-inventory.spec.ts | AAD auth failure named; nextLink origin and path check | https://management.azure.com/subscriptions/{subscription}/resources | GET /inventory | port | API/data | unit |
| azure | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### github

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| github | actions | inventory: github-workflow | live read | control/api/src/capabilities/compute/github-actions.adapter.ts / control/api/src/capabilities/compute/github-actions.adapter.spec.ts; control/api/test/contract/github.contract.spec.ts | Only admin repositories; 401; page and per_page pagination | https://api.github.com/user/repos then /repos/{owner}/{repo}/actions/workflows | GET /inventory | port | API/data | unit+contract |
| github | actions | verify: access check (dedicated verifyAccess) | verify | control/api/src/capabilities/compute/github-actions.adapter.ts / control/api/test/routing.e2e-spec.ts | 401 surfaced; all 403/404 become one 403; no repository is an error | https://api.github.com/user/repos then workflows?per_page=1 | POST /credentials-check | port | API/data | e2e |

### grafana-cloud

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| grafana-cloud | stacks | inventory: grafana-stack | live read | control/api/src/capabilities/monitoring/grafana-cloud.adapter.ts / control/api/src/capabilities/monitoring/grafana-cloud.adapter.spec.ts; control/api/test/contract/grafana-cloud.contract.spec.ts | 401/403; no pageSize parameter (the endpoint answers 409); single page | https://grafana.com/api/orgs/{org}/instances | GET /inventory | port | API/data | unit+contract |
| grafana-cloud | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### mongodb-atlas

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mongodb-atlas | database | inventory: atlas-cluster | live read | control/api/src/capabilities/database/mongodb-atlas.adapter.ts / control/api/src/capabilities/database/mongodb-atlas.adapter.spec.ts; control/api/test/contract/mongodb-atlas.contract.spec.ts | Digest challenge; pageNum loop guard; 401 | https://cloud.mongodb.com/api/atlas/v2/groups then /clusters | GET /inventory | port | API/data | unit+contract |
| mongodb-atlas | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### sentry

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sentry | projects | inventory: sentry-project | live read | control/api/src/capabilities/monitoring/sentry.adapter.ts / control/api/src/capabilities/monitoring/sentry.adapter.spec.ts; control/api/test/contract/sentry.contract.spec.ts | Link header loop guard; 401; per_page=100 | https://sentry.io/api/0/organizations/ then /{org}/projects/ | GET /inventory | port | API/data | unit+contract |
| sentry | all remote services | verify: access check (inventory-based) | verify | control/api/src/credentials/credential-checks.ts / control/api/test/routing.e2e-spec.ts | 401/403 rejected; timeout unavailable; 60 s cooldown | POST /credentials-check | routing e2e | port | API/data | e2e |

### Cross-Provider grants (not counted in the 17-Provider totals)

| Provider | Service | Operation | Status | Evidence (code / test) | Known errors | URL / entitlement | Tested route | Disposition | Owner | Test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| control | mcp.remote-oauth | grant: authorize | grant | control/api/src/mcp-access/mcp-access.controller.ts / control/api/test/flows.e2e-spec.ts; control/mcp/test/remote-oauth.test.ts | Bridge bearer required; revoked grant; service not in directory; full-accounts vs fixed accounts | POST /mcp-access/grants; remote MCP /mcp | POST /mcp-access/grants (flows e2e) | port | API/data | e2e |
| control | mcp.remote-oauth | grant: invoke | grant | control/api/src/mcp-access/mcp-access.controller.ts / control/api/test/flows.e2e-spec.ts | Operation not allowed by access level; account not in grant; act permission map | POST /mcp-access/invoke | POST /mcp-access/invoke (flows e2e) | port | API/data | e2e |
| control | mcp.remote-oauth | grant: revoke | grant | control/api/src/mcp-access/mcp-access.controller.ts / control/api/test/flows.e2e-spec.ts | 404 unknown authorization; key retirement reconciles retired MCP Flow | POST /mcp-access/authorizations/:id/revoke | flows e2e | port | API/data | e2e |
| control | ai.inference | grant: issue AI inference key (disabled) | grant | control/api/src/flows/flow-policy.ts; control/docs/access-flows/catalog.yaml / control/api/test/flow-policy.e2e-spec.ts | Policy disabled until a scoped handler and account-scoped quota evidence exist | otherFlows.ai.inference | GET /flows/catalog (policy) | port | API/data | policy |

## Cross-cutting inventories

### API cursors

Every pagination mechanism the baseline follows, and its loop guard.

| Provider / surface | Adapter | Cursor | Guard | Owner | Test |
| --- | --- | --- | --- | --- | --- |
| cloudflare | database/cloudflare-d1.adapter.ts | result_info page, per_page=100 | total_pages or short page | API/data | adapter spec |
| cloudflare | cache/cloudflare-kv.adapter.ts | page | total_count | API/data | adapter spec |
| cloudflare | queue/cloudflare-queues.adapter.ts | page | total_pages | API/data | adapter spec |
| cloudflare | network/cloudflare-zones.adapter.ts | page, per_page=50 | total_pages or short page | API/data | adapter spec |
| cloudflare | ai/cloudflare-workers-ai.adapter.ts | page, per_page=100 | total_pages or short page | API/data | adapter spec |
| cloudflare | storage/cloudflare-r2.adapter.ts | result_info.cursor | repeated cursor | API/data | adapter spec |
| cloudflare | credentials/cloudflare-connection.ts | page, per_page | total_count or total_pages | API/data | none (discovery) |
| cloudflare | access-keys/r2-access.ts | tokens page, per_page=50 | total_pages or short page | API/data | r2-access.spec (partial) |
| oracle-cloud | OCI list adapters (network, database, storage, compute, monitoring, costs) | opc-next-page header, echoed as page | repeated page token | API/data | adapter specs + contract |
| vercel | compute/vercel-deployments.adapter.ts | pagination.next timestamp, sent as until | null next or repeated | API/data | adapter spec + contract |
| neon | database/neon.adapter.ts | pagination.cursor query | repeated cursor | API/data | adapter spec + contract |
| mongodb-atlas | database/mongodb-atlas.adapter.ts | pageNum and itemsPerPage=500 | totalCount or short page | API/data | contract |
| sentry | monitoring/sentry.adapter.ts | Link rel=next header | no next or results=false | API/data | contract |
| aws | cloud-inventory/aws.adapter.ts | SDK NextToken | repeated token | API/data | cloud-inventory spec |
| google-cloud | cloud-inventory/google.adapter.ts | nextPageToken | repeated token | API/data | cloud-inventory spec |
| azure | cloud-inventory/azure.adapter.ts | nextLink | visited URL set and origin/path check | API/data | cloud-inventory spec |
| github | compute/github-actions.adapter.ts | page and per_page=100 | short page, total_count | API/data | adapter spec + contract |
| turso | database/turso.adapter.ts | none (one request per organization) | n/a | API/data | contract |
| supabase, upstash, firecrawl, context7, resend, grafana-cloud | their adapters | none (single-answer endpoints) | n/a | API/data | contract |
| control API | routing decision log | GET /decisions/page before=<id> | limit 1-500 | API/data | router spec |
| control API | control records | after=<key> key cursor | listAll loops by last key | API/data | flows e2e |

### Redirects

Every production fetch that sets redirect: 'error', so a Provider redirect can never be followed to another host with Credentials attached.

| Path | Requests | Why | Owner |
| --- | --- | --- | --- |
| control/api/src/hosted-state.ts | Control state Worker calls | State RPC must not be redirected. | API/data |
| control/api/src/credentials/cloudflare-connection.ts | Cloudflare discovery calls | Credentials attached. | API/data |
| control/api/src/settings/oracle-cloud-discovery.ts | OCI discovery | Signed request. | API/data |
| control/api/src/capabilities/cloud-inventory/google.adapter.ts | Token exchange, Asset Inventory | Service-account JWT and Bearer token. | API/data |
| control/api/src/capabilities/cloud-inventory/azure.adapter.ts | AAD token, ARM resources | Client secret and Bearer token. | API/data |
| control/api/src/capabilities/storage/cloudflare-r2.adapter.ts | R2 jurisdiction list | Cloudflare token. | API/data |
| control/api/src/capabilities/storage/supabase-buckets.adapter.ts | Bucket provision | Service key. | API/data |
| control/api/src/capabilities/ai/context7-ai.adapter.ts | Documentation search act | API key. | API/data |
| control/api/src/notifications/resend.adapter.ts | Domain inventory | API key. | API/data |
| control/api/src/quotas/collectors/provider-usage.ts | Collector usage calls | API key. | API/data |
| control/api/src/quotas/drift-forum.ts | Discord forum post | n/a | API/data |
| control/api/src/access-keys/r2-access.ts | Bucket lookup, permission groups, token create/list/roll/revoke, details sections | Cloudflare token and account token issuer. | API/data |
| control/api/src/operations/operations.controller.ts | Proxy status probe | n/a | API/data |

### Auth headers and Credential fields

| Provider | Wire authentication | Credential fields | Owner |
| --- | --- | --- | --- |
| cloudflare | authorization: Bearer <API token> | cloudflareApiToken, cloudflareAccountId (optional cloudflareR2IssuerToken, cloudflareEmailEndpoint, cloudflareFrom, cloudflareTo) | API/data |
| oracle-cloud | OCI HTTP Signature: authorization: Signature version="1", keyId="tenancy/user/fingerprint", algorithm="rsa-sha256", headers="...", signature plus host, date, x-content-sha256, content-type, content-length on writes | oracleOcid, oraclePrivateKey, oracleUserOcid, oracleFingerprint, oracleRegion, oracleCompartmentId, oracleOnsTopicId | API/data |
| vercel | authorization: Bearer <token> | vercelToken | API/data |
| firecrawl | authorization: Bearer <key> | firecrawlApiKey | API/data |
| context7 | authorization: Bearer <key> | context7ApiKey | API/data |
| neon | authorization: Bearer <key> | neonApiKey | API/data |
| supabase | authorization: Bearer <access token>; Storage provision adds apikey and Bearer <service key> | supabaseAccessToken, supabaseProjectRef, supabaseStorageServiceKey | API/data |
| turso | authorization: Bearer <platform token> | tursoApiToken | API/data |
| upstash | Developer API: Basic email:api key; Redis REST: Bearer <REST token> | upstashEmail, upstashApiKey | API/data |
| resend | authorization: Bearer <key> | resendApiKey, resendFrom, resendTo, resendSubject | API/data |
| aws | AWS SigV4 through the SDK (Authorization: AWS4-HMAC-SHA256 ...) | awsAccessKeyId, awsSecretAccessKey, awsRegion, awsSessionToken | API/data |
| google-cloud | authorization: Bearer <OAuth token> from a signed service-account JWT assertion | googleCloudProjectId, googleCloudServiceAccountKey | API/data |
| azure | authorization: Bearer <AAD token> from client credentials | azureTenantId, azureClientId, azureClientSecret, azureSubscriptionId | API/data |
| github | authorization: Bearer <token>, accept: application/vnd.github+json, x-github-api-version: 2026-03-10 | githubToken | API/data |
| grafana-cloud | authorization: Bearer <Cloud Access Policy token> | grafanaCloudApiToken, grafanaCloudStackId (organization slug) | API/data |
| mongodb-atlas | HTTP Digest (public key username, private key password) | mongodbAtlasPublicKey, mongodbAtlasPrivateKey | API/data |
| sentry | authorization: Bearer <auth token> | sentryAuthToken | API/data |
| control API | authorization: Bearer <CONTROL_MCP_BRIDGE_TOKEN> for MCP bridge; Bearer <CRON_SECRET> for sample routes; gateway bearer cg_... for issued keys | n/a | API/data |

### Default accounts

- Every Provider has the implicit Account `default` (DEFAULT_ACCOUNT in control/api/src/credentials/credentials.ts). It is first in every account list and cannot be deleted (hosted-state.ts rejects deleting it). Owner: API/data.
- The default Account is the only one that reads environment variables named after a Credential field (CLOUDFLARE_API_TOKEN for cloudflareApiToken), and the only one that reads legacy file shapes (Capability keys directly under a Provider, or Provider-wide fields). Owner: API/data.
- Named Accounts carry stable identities: hosted rows have an immutable storage ID, and a label rename keeps Credentials and quota counters (accountIdentity in credential-store.ts and hosted-state.ts). Owner: API/data.
- ACCOUNT_CREDENTIAL_SCOPE (`__shared`) stores Account-wide defaults, used by OCI for oracleCompartmentId and signing-key overrides. Owner: API/data.
- Account-bound Credential bundles (accountCredentialFields in stored-adapters.provider.ts) are reused across services of the same Account: oracle-cloud, vercel, firecrawl, supabase, upstash, aws, google-cloud and azure. Owner: API/data.
- Cloudflare is special: a token can see several upstream Accounts, so Control maps upstream Account IDs to local Account labels (cloudflare-connection.ts) and shares the token across them. Owner: API/data.
- Supabase's supabaseProjectRef is a service target inside one Account, not an Account of its own. Owner: API/data.

### Proxy topology

| Hop | Address | Owner / notes |
| --- | --- | --- |
| MySQL client (tailnet) | xiro-a1:3307 | control/proxy TCP relay (Bun), systemd control-proxy.service |
| Proxy metrics | xiro-a1:127.0.0.1:3308 /proxy/status | PROXY_METRICS_PORT, optional PROXY_STATUS_TOKEN |
| Tunnel | control-proxy.resonance.io.vn | cloudflared on xiro-a1, token required |
| Control API | GET /proxy/status | control/api/src/proxy/proxy.controller.ts reads PROXY_STATUS_URL (default http://127.0.0.1:3308/proxy/status) and re-exposes it |
| Dashboard | Settings and Overview proxy card | Reads the API, never the proxy directly |
| Upstream | MySQL HeatWave Free 10.0.1.135:3306 | Private VCN 10.0.0.0/16 |
| Admin | ssh ubuntu@xiro-a1 | Tailscale SSH only, no public ports |

The relay is a separate process because serverless platforms cannot hold a long-lived TCP listener: it runs on a VM (xiroserver today, Oracle A1 later) and never on Vercel. It forwards bytes untouched, so it never sees MySQL Credentials. Evidence: control/proxy/README.md, control/proxy/src/{proxy,status,metrics,config}.ts, control/proxy/test/{proxy.test.ts,mysql.integration.test.ts}, control/api/src/proxy/*, control/docs/architecture.md.

### Cron and schedule

| Scheduler | Entry | Schedule | Action | Auth | Owner | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| Vercel cron | /api/sample-quotas | 0 0 * * * (daily 00:00 UTC) | Quota capture and retired-key reconcile | Bearer CRON_SECRET | Platform | control/deploy/vercel.json; operations.controller.ts |
| Vercel cron | /api/sample-credentials | 0 20 * * * (daily 20:00 UTC) | Daily Provider access checks | Bearer CRON_SECRET | Platform | control/deploy/vercel.json; operations.controller.ts |
| API process (not hosted) | QuotaSampler | every 600000 ms (10 min) | Quota observations, key retirement reconcile | in-process | API/data | control/api/src/operations/quota-sampler.ts |
| API process (not hosted) | QuotaSampler | daily at 20:00 UTC | CredentialChecks.daily | in-process | API/data | quota-sampler.ts; credential-checks.ts |
| GitHub Actions | control-quota-review.yml | 20 2 * * 1 (weekly Monday 02:20 UTC) | Review Control quota sources | repository workflow | Platform | .github/workflows/control-quota-review.yml |

The Vercel deployment config is retired in the manifest (control/deploy/vercel.json, retire, Platform): Ostia must move both crons to its own scheduler in Wave 2 or 6. The proxy has no cron; systemd restarts it (Restart=always).

## Review queue

Rows with no test evidence. Every other row has a disposition, owner and test.

| # | Row | Missing | Reason | Resolve in |
| --- | --- | --- | --- | --- |
| 1 | cloudflare vectorize inventory | test | No adapter spec; search/index.spec only checks factory registration. | Wave 3 (Cloudflare) |
| 2 | upstash vector inventory | test | No adapter spec; search/index.spec only checks factory registration. | Wave 4 (Upstash) |
| 3 | oracle-cloud object-storage provision | test | Spec covers inventory and signing, not bucket create/destroy. | Wave 4 (OCI) |
| 4 | supabase storage-bucket provision | test | Spec covers provisionConfigured, not create/destroy. | Wave 5 (Supabase) |
| 5 | resend email domain inventory | test | Adapter spec covers send only; contract covers send only. | Wave 4 (Resend) |

Partial coverage, not missing a test but weaker than it looks: R2 token issue/rotate/revoke/details are exercised with an overridden R2Access in flows e2e and only expiry/recovery in r2-access.spec; AWS, Google Cloud and Azure have unit coverage but no contract test; the Cloudflare contract covers only D1; the GitHub contract proves repository scoping but the emulator cannot seed workflows.

## Totals

- Rows: 96 (92 Provider rows across 17 Providers, 4 cross-Provider grants).
- By status: config-only 5, live read 45, verify 17, write 8, provision 7, grant 10, collector 4.
- By disposition: port 88, replace 8. The 49 archive and 5 retire paths of the Wave 0.1 manifest are QA evidence and deployment config, not Provider operations, so they do not appear as matrix rows.
- Review queue: 5 rows without a test.
- Providers covered: 17 of 17; every Provider has at least one inventory row and one verify row.

## Open questions

1. Verify is counted once per Provider (all remote services) because CredentialChecks loops the registered adapters; should the target matrix keep a per-service verify row instead?
2. Only r2, search, documentation and MCP have grant handlers today. Which Wave owns the remaining catalog Flows (query/execute, object read/write, queue publish, inference)?
3. Workers AI free allowance (Neurons) has no public usage endpoint, so ai.inference and Cloudflare AI quota admission have no measurable source yet.
4. Turso's organization database list is read as one page; does the Platform API paginate it?
5. Resend balanced-control stays disabled until independent quota pools and equivalent sender grants are verified; is one Resend account enough for the first release?
6. CONTROL_CLOUDFLARE_ONLY_QA hides every Flow except R2 in local QA; does Ostia keep that mode?
7. The Vercel crons retire with the deployment; which Ostia scheduler takes over sample-quotas and sample-credentials?
8. OCI root-compartment semantics differ per service (ADR 0018); should the matrix split tenancy-root from child-compartment scopes?
9. Sentry region hosts (us.sentry.io, de.sentry.io) are not modelled; is the default sentry.io host acceptable for beta?
10. grafanaCloudStackId stores an organization slug, not a stack ID; rename the field during the port?

## Reproduce

```sh
# Confirm the Hub checkout is at the baseline SHA
git -C /home/xiro/workspace/hub rev-parse HEAD

# Target catalog and policy
sed -n '1,260p' /home/xiro/workspace/hub/control/docs/access-flows/catalog.yaml
cat /home/xiro/workspace/hub/control/docs/access-flows/policies.yaml

# Provider registry and adapter registrations
sed -n '1,160p' /home/xiro/workspace/hub/control/api/src/providers/provider-catalog.ts
grep -n 'ADAPTERS\|new .*Inventory' /home/xiro/workspace/hub/control/api/src/providers/capability-adapters.provider.ts

# Credential fields per Provider and Capability
sed -n '1,260p' /home/xiro/workspace/hub/control/api/src/credentials/stored-adapters.provider.ts

# The contract suites this matrix cites
ls /home/xiro/workspace/hub/control/api/test/contract
```
