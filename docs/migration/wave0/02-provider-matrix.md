# Wave 0.2 - Provider x Service x operation matrix

Baseline inventory of every Provider operation the Control center serves, the operations the target
catalog proposes, and the state of each between them. This is the source of truth for later
port/replace/retire decisions.

| Field | Value |
| --- | --- |
| Ticket | The-Resonance-Team/ostia#3 (map #1) |
| Owner | API/data |
| Written | 2026-12-16 |
| Source repository | xirothedev/hub |
| Baseline SHA | c73fb6313f0037290c0f4356d7d383545aa036d6 |
| Source plan | docs/specs/provider-first-saas-rewrite.md (Wave 0.2) |
| Target policy | ADR 0016, control/docs/access-flows/catalog.yaml, control/docs/access-flows/policies.yaml |
| Manifest | docs/migration/wave0/01-baseline-manifest.md (659 paths) |
| Providers | 17 (PROVIDERS in control/api/src/providers/provider-catalog.ts) |
| Target services | 63 |
| Target operations | 135 target rows = 114 distinct catalog operations (115 entries across 64 flows) + 21 path steps |
| Matrix rows | 175 (status: config-only 98, live read 55, verify 2, write 8, provision 7, grant 1, collector 4) |
| Dispositions | port 169, replace 6 |
| Review queue | 105 rows |

## Scope and method

The plan was written against Hub 916c3e3c; this inventory is pinned to c73fb631 (Wave 0.1 drift: 8 added, 0 removed, all Oracle Cloud surfaces inside Control).

A row is one Provider x Service x operation. Services and operations come from the versioned target
catalog (control/docs/access-flows/catalog.yaml); baseline-only operations (inventory, act, provision,
verify, collector) are added where the code serves something the catalog does not name. Every row
carries an evidence path to Hub code at the pinned SHA and to the test that exercises it, the
disposition and owner from the Wave 0.1 manifest, and the HTTP route or MCP surface that reaches it.

The 175 rows are 135 target rows (every catalog operation entry and path step) plus 40 baseline-only
rows (35 inventory, 4 collector and 1 verify-access) that the catalog does not name. The tested route
is the operation's route when a handler exists and GET /providers (the Provider inventory) for a row
with no runtime handler.

### Three states kept apart

- Code baseline: what Hub code at c73fb631 actually implements, read from the adapters, registry,
  controllers, MCP server, proxy and collectors.
- Test environment: what the tests actually exercise. Contract tests run adapters against
  emulated upstreams (control/api/test/support/fake-server.ts and fakes/), e2e tests drive the
  Nest app with fake credentials, and UI e2e drives the dashboard with fixtures. No test in CI
  reaches a real Provider: api-test/real/real-crud.spec.ts talks to real Providers with the real
  Credentials file only when RUN_REAL_CRUD=1, and never runs in CI. CONTROL_CLOUDFLARE_ONLY_QA=1
  narrows the active Provider set to Cloudflare in QA. Cloudflare Vectorize and Upstash Vector have
  no adapter spec (the shared cloud-inventory spec covers AWS, Google Cloud and Azure), so their rows
  cite api/providers/provider-registry.spec.ts, which covers registration and credential wiring only.
- Target policy: ADR 0016 plus the versioned catalog and policies. The catalog proposes 63
  services; policies.yaml enables only four flows at this revision: cloudflare.r2.single-native
  (new-bucket path disabled), firecrawl.search.balanced-control, context7.documentation.balanced-control
  and mcp.remote-oauth. resend.email.balanced-control and ai.inference are disabled.

### Status vocabulary

| Status | Meaning in this matrix |
| --- | --- |
| config-only | Only a credential or configuration adapter exists; no runtime operation is implemented. The generic adapter (api/credentials/credential-capability.adapter.ts) lists credential fields with unknown headroom. |
| live read | A read-only call is implemented: an inventory (list) call, or a read action through act() (get, read, search). |
| verify | An access verification step is implemented: verifyAccess, or the R2 bucket lookup that issuance performs before minting a key. |
| write | A mutating act() operation is implemented (put, set, delete, infer, send, publish). |
| provision | A provision() create/destroy operation is implemented. |
| grant | Key or Flow issuance is implemented (access keys, native R2 token, MCP OAuth). |
| collector | A quota collector measures the Provider allowance. |

A target operation with no baseline handler is config-only and enters the review queue with a
reason. write, provision, grant and verify are used only where the baseline code really
implements that depth.

### Path legend

Evidence paths are relative to the Hub root at c73fb631:

| Prefix | Expands to |
| --- | --- |
| api/ | control/api/src/ |
| api-test/ | control/api/test/ |
| mcp/ | control/mcp/src/ |
| mcp-test/ | control/mcp/test/ |
| proxy/ | control/proxy/src/ |
| proxy-test/ | control/proxy/test/ |
| policy/ | control/docs/access-flows/ |
| contracts/ | packages/control-contracts/src/ |
| deploy/ | control/deploy/ |
| ui/ | control/ui/src/ |

## Three-state comparison

| Provider | Code baseline at c73fb631 | What the test environment exercises | Target policy (ADR 0016 + versioned catalog) |
| --- | --- | --- | --- |
| cloudflare | Specific adapters for AI, cache, compute, database (D1), network, queue, search, storage (R2) and notifications (Email Worker); provisioning for R2, D1, KV and Queues; native R2 key issuance. | contract/cloudflare (D1 create then inventory then destroy); its adapter specs; flows, network, provision, routing, settings e2e; UI provider-services. | 10 services; only cloudflare.r2.single-native is enabled (new-bucket path disabled); every other Flow is disabled by default. |
| oracle-cloud | Specific adapters for network, database, storage, compute, monitoring and notifications (ONS publish); provisioning for NoSQL tables and Object Storage buckets. | contract/oracle-cloud (every served capability, two accounts, opc-next-page); its adapter specs; network, routing, settings and analytics e2e; UI oracle-cloud. | 9 services; no OCI Flow is enabled (defaults are disabled). |
| vercel | Deployment inventory only; notifications and monitoring are credential-only. | contract/vercel; deployment adapter spec. | 3 services; all Flows disabled. |
| firecrawl | Team credit inventory, search act and credit collector. | contract/firecrawl; search adapter spec; firecrawl collector spec. | 2 services; search balanced-control enabled, agent disabled. |
| context7 | Teamspace inventory, documentation search act and usage collector. | contract/context7; AI adapter spec; provider-allowances (one ledger per verified teamspace). | 1 service; documentation balanced-control enabled. |
| neon | Project inventory only. | contract/neon; project adapter spec. | 1 service; disabled. |
| supabase | Project, bucket and edge-function inventory; storage bucket provisioning. | contract/supabase; three adapter specs. | 3 services; disabled. |
| turso | Organization database inventory. | contract/turso; adapter spec. | 1 service; disabled. |
| upstash | Redis, QStash and Vector inventory; Redis act; bandwidth collector. | contract/upstash; two adapter specs (Redis, QStash; Vector has no spec); upstash collector spec. | 3 services; disabled. |
| resend | Email send and usage collector. | contract/resend; adapter spec; provider-allowances. | 1 service; both profiles disabled (balanced needs independent verified pools). |
| aws | Cloud Control inventory for compute, storage and database. | cloud-inventory spec with an injected Cloud Control list; no contract test. | 6 services; disabled. |
| google-cloud | Cloud Asset inventory for compute, storage, database, queue, ai and monitoring. | cloud-inventory spec with an injected fetch and a generated key. | 13 services; disabled. |
| azure | ARM inventory for compute and ai. | cloud-inventory spec with an injected fetch. | 6 services; disabled. |
| github | Workflow inventory and access verification. | contract/github; adapter spec. | 1 service; disabled. |
| grafana-cloud | Stack inventory. | contract/grafana-cloud; adapter spec. | 1 service; disabled. |
| mongodb-atlas | Cluster inventory with Digest auth. | contract/mongodb-atlas; adapter spec. | 1 service; disabled. |
| sentry | Project inventory with Link pagination. | contract/sentry; adapter spec. | 1 service; disabled. |

## Provider matrix
### cloudflare

Target catalog: 10 services. Baseline rows: 34.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cloudflare | r2 | inventory | live read | api/capabilities/storage/cloudflare-r2.adapter.ts<br>api/capabilities/provision/cloudflare-r2.adapter.ts<br>api/access-keys/r2-access.ts | List pages by result_info.cursor; a missing token names the field; a bucket lookup failure is a 502; the new-bucket path is disabled by policy. Inventory: R2 bucket list. | https://api.cloudflare.com/client/v4; R2 endpoint https://{accountId}[.{jurisdiction}].r2.cloudflarestorage.com | GET /inventory | port | API/data | api/capabilities/storage/cloudflare-r2.adapter.spec.ts<br>api/capabilities/provision/cloudflare-r2.adapter.spec.ts<br>api/access-keys/r2-access.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | r2 | verify-bucket (existing-bucket) | verify | api/capabilities/storage/cloudflare-r2.adapter.ts<br>api/capabilities/provision/cloudflare-r2.adapter.ts<br>api/access-keys/r2-access.ts | List pages by result_info.cursor; a missing token names the field; a bucket lookup failure is a 502; the new-bucket path is disabled by policy. | https://api.cloudflare.com/client/v4; R2 endpoint https://{accountId}[.{jurisdiction}].r2.cloudflarestorage.com | GET/POST /access-keys | replace | API/data | api/capabilities/storage/cloudflare-r2.adapter.spec.ts<br>api/capabilities/provision/cloudflare-r2.adapter.spec.ts<br>api/access-keys/r2-access.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | r2 | issue-key (existing-bucket) | grant | api/capabilities/storage/cloudflare-r2.adapter.ts<br>api/capabilities/provision/cloudflare-r2.adapter.ts<br>api/access-keys/r2-access.ts | List pages by result_info.cursor; a missing token names the field; a bucket lookup failure is a 502; the new-bucket path is disabled by policy. | https://api.cloudflare.com/client/v4; R2 endpoint https://{accountId}[.{jurisdiction}].r2.cloudflarestorage.com | GET/POST /access-keys | replace | API/data | api/capabilities/storage/cloudflare-r2.adapter.spec.ts<br>api/capabilities/provision/cloudflare-r2.adapter.spec.ts<br>api/access-keys/r2-access.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | r2 | provision-bucket-and-key (new-bucket) | provision | api/capabilities/storage/cloudflare-r2.adapter.ts<br>api/capabilities/provision/cloudflare-r2.adapter.ts<br>api/access-keys/r2-access.ts | List pages by result_info.cursor; a missing token names the field; a bucket lookup failure is a 502; the new-bucket path is disabled by policy. Resource provision and native R2 key issuance exist; the path needs CONTROL encryption and a measured R2 allowance. | https://api.cloudflare.com/client/v4; R2 endpoint https://{accountId}[.{jurisdiction}].r2.cloudflarestorage.com | POST /provision | port | API/data | api/capabilities/storage/cloudflare-r2.adapter.spec.ts<br>api/capabilities/provision/cloudflare-r2.adapter.spec.ts<br>api/access-keys/r2-access.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | d1 | inventory | live read | api/capabilities/database/cloudflare-d1.adapter.ts<br>api/capabilities/provision/cloudflare-d1.adapter.ts | page/per_page until total; a missing token names the field; Provider errors surface status and messages. Inventory: D1 database list. | https://api.cloudflare.com/client/v4/accounts/{accountId}/d1/database | GET /inventory | port | API/data | api/capabilities/database/cloudflare-d1.adapter.spec.ts<br>api/capabilities/provision/cloudflare-d1.adapter.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | d1 | query | config-only | api/capabilities/database/cloudflare-d1.adapter.ts<br>api/capabilities/provision/cloudflare-d1.adapter.ts | page/per_page until total; a missing token names the field; Provider errors surface status and messages. | https://api.cloudflare.com/client/v4/accounts/{accountId}/d1/database | GET /providers | port | API/data | api/capabilities/database/cloudflare-d1.adapter.spec.ts<br>api/capabilities/provision/cloudflare-d1.adapter.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | d1 | execute | config-only | api/capabilities/database/cloudflare-d1.adapter.ts<br>api/capabilities/provision/cloudflare-d1.adapter.ts | page/per_page until total; a missing token names the field; Provider errors surface status and messages. | https://api.cloudflare.com/client/v4/accounts/{accountId}/d1/database | GET /providers | port | API/data | api/capabilities/database/cloudflare-d1.adapter.spec.ts<br>api/capabilities/provision/cloudflare-d1.adapter.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | d1 | verify-database (existing-database) | config-only | api/capabilities/database/cloudflare-d1.adapter.ts<br>api/capabilities/provision/cloudflare-d1.adapter.ts | page/per_page until total; a missing token names the field; Provider errors surface status and messages. No baseline handler for this path step. | https://api.cloudflare.com/client/v4/accounts/{accountId}/d1/database | GET /providers | port | API/data | api/capabilities/database/cloudflare-d1.adapter.spec.ts<br>api/capabilities/provision/cloudflare-d1.adapter.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | d1 | issue-key (existing-database) | config-only | api/capabilities/database/cloudflare-d1.adapter.ts<br>api/capabilities/provision/cloudflare-d1.adapter.ts | page/per_page until total; a missing token names the field; Provider errors surface status and messages. No baseline handler for this path step. | https://api.cloudflare.com/client/v4/accounts/{accountId}/d1/database | GET /providers | port | API/data | api/capabilities/database/cloudflare-d1.adapter.spec.ts<br>api/capabilities/provision/cloudflare-d1.adapter.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | d1 | provision-database-and-key (new-database) | provision | api/capabilities/database/cloudflare-d1.adapter.ts<br>api/capabilities/provision/cloudflare-d1.adapter.ts | page/per_page until total; a missing token names the field; Provider errors surface status and messages. Resource provision exists; the key half has no baseline handler. | https://api.cloudflare.com/client/v4/accounts/{accountId}/d1/database | POST /provision | port | API/data | api/capabilities/database/cloudflare-d1.adapter.spec.ts<br>api/capabilities/provision/cloudflare-d1.adapter.spec.ts<br>api-test/contract/cloudflare.contract.spec.ts |
| cloudflare | workers-kv | inventory | live read | api/capabilities/cache/cloudflare-kv.adapter.ts<br>api/capabilities/provision/cloudflare-kv.adapter.ts | page/per_page until total_count; act needs a namespaceId and key; path escapes are rejected; values are read raw. Inventory: Workers KV namespace list. | https://api.cloudflare.com/client/v4/accounts/{accountId}/storage/kv/namespaces | GET /inventory | port | API/data | api/capabilities/cache/cloudflare-kv.adapter.spec.ts<br>api/capabilities/provision/cloudflare-kv.adapter.spec.ts |
| cloudflare | workers-kv | get-entry | live read | api/capabilities/cache/cloudflare-kv.adapter.ts<br>api/capabilities/provision/cloudflare-kv.adapter.ts | page/per_page until total_count; act needs a namespaceId and key; path escapes are rejected; values are read raw. | https://api.cloudflare.com/client/v4/accounts/{accountId}/storage/kv/namespaces | POST /act | port | API/data | api/capabilities/cache/cloudflare-kv.adapter.spec.ts<br>api/capabilities/provision/cloudflare-kv.adapter.spec.ts |
| cloudflare | workers-kv | put-entry | write | api/capabilities/cache/cloudflare-kv.adapter.ts<br>api/capabilities/provision/cloudflare-kv.adapter.ts | page/per_page until total_count; act needs a namespaceId and key; path escapes are rejected; values are read raw. | https://api.cloudflare.com/client/v4/accounts/{accountId}/storage/kv/namespaces | POST /act | port | API/data | api/capabilities/cache/cloudflare-kv.adapter.spec.ts<br>api/capabilities/provision/cloudflare-kv.adapter.spec.ts |
| cloudflare | workers-kv | delete-entry | write | api/capabilities/cache/cloudflare-kv.adapter.ts<br>api/capabilities/provision/cloudflare-kv.adapter.ts | page/per_page until total_count; act needs a namespaceId and key; path escapes are rejected; values are read raw. | https://api.cloudflare.com/client/v4/accounts/{accountId}/storage/kv/namespaces | POST /act | port | API/data | api/capabilities/cache/cloudflare-kv.adapter.spec.ts<br>api/capabilities/provision/cloudflare-kv.adapter.spec.ts |
| cloudflare | workers-kv | verify-namespace (existing-namespace) | config-only | api/capabilities/cache/cloudflare-kv.adapter.ts<br>api/capabilities/provision/cloudflare-kv.adapter.ts | page/per_page until total_count; act needs a namespaceId and key; path escapes are rejected; values are read raw. No baseline handler for this path step. | https://api.cloudflare.com/client/v4/accounts/{accountId}/storage/kv/namespaces | GET /providers | port | API/data | api/capabilities/cache/cloudflare-kv.adapter.spec.ts<br>api/capabilities/provision/cloudflare-kv.adapter.spec.ts |
| cloudflare | workers-kv | issue-key (existing-namespace) | config-only | api/capabilities/cache/cloudflare-kv.adapter.ts<br>api/capabilities/provision/cloudflare-kv.adapter.ts | page/per_page until total_count; act needs a namespaceId and key; path escapes are rejected; values are read raw. No baseline handler for this path step. | https://api.cloudflare.com/client/v4/accounts/{accountId}/storage/kv/namespaces | GET /providers | port | API/data | api/capabilities/cache/cloudflare-kv.adapter.spec.ts<br>api/capabilities/provision/cloudflare-kv.adapter.spec.ts |
| cloudflare | workers-kv | provision-namespace-and-key (new-namespace) | provision | api/capabilities/cache/cloudflare-kv.adapter.ts<br>api/capabilities/provision/cloudflare-kv.adapter.ts | page/per_page until total_count; act needs a namespaceId and key; path escapes are rejected; values are read raw. Resource provision exists; the key half has no baseline handler. | https://api.cloudflare.com/client/v4/accounts/{accountId}/storage/kv/namespaces | POST /provision | port | API/data | api/capabilities/cache/cloudflare-kv.adapter.spec.ts<br>api/capabilities/provision/cloudflare-kv.adapter.spec.ts |
| cloudflare | queues | inventory | live read | api/capabilities/queue/cloudflare-queues.adapter.ts<br>api/capabilities/provision/cloudflare-queues.adapter.ts | page/per_page; a missing token names the field; no baseline publish handler. Inventory: Queue list. | https://api.cloudflare.com/client/v4/accounts/{accountId}/queues | GET /inventory | port | API/data | api/capabilities/queue/cloudflare-queues.adapter.spec.ts<br>api/capabilities/provision/cloudflare-queues.adapter.spec.ts |
| cloudflare | queues | publish-message | config-only | api/capabilities/queue/cloudflare-queues.adapter.ts<br>api/capabilities/provision/cloudflare-queues.adapter.ts | page/per_page; a missing token names the field; no baseline publish handler. | https://api.cloudflare.com/client/v4/accounts/{accountId}/queues | GET /providers | port | API/data | api/capabilities/queue/cloudflare-queues.adapter.spec.ts<br>api/capabilities/provision/cloudflare-queues.adapter.spec.ts |
| cloudflare | queues | verify-queue (existing-queue) | config-only | api/capabilities/queue/cloudflare-queues.adapter.ts<br>api/capabilities/provision/cloudflare-queues.adapter.ts | page/per_page; a missing token names the field; no baseline publish handler. No baseline handler for this path step. | https://api.cloudflare.com/client/v4/accounts/{accountId}/queues | GET /providers | port | API/data | api/capabilities/queue/cloudflare-queues.adapter.spec.ts<br>api/capabilities/provision/cloudflare-queues.adapter.spec.ts |
| cloudflare | queues | issue-key (existing-queue) | config-only | api/capabilities/queue/cloudflare-queues.adapter.ts<br>api/capabilities/provision/cloudflare-queues.adapter.ts | page/per_page; a missing token names the field; no baseline publish handler. No baseline handler for this path step. | https://api.cloudflare.com/client/v4/accounts/{accountId}/queues | GET /providers | port | API/data | api/capabilities/queue/cloudflare-queues.adapter.spec.ts<br>api/capabilities/provision/cloudflare-queues.adapter.spec.ts |
| cloudflare | queues | provision-queue-and-key (new-queue) | provision | api/capabilities/queue/cloudflare-queues.adapter.ts<br>api/capabilities/provision/cloudflare-queues.adapter.ts | page/per_page; a missing token names the field; no baseline publish handler. Resource provision exists; the key half has no baseline handler. | https://api.cloudflare.com/client/v4/accounts/{accountId}/queues | POST /provision | port | API/data | api/capabilities/queue/cloudflare-queues.adapter.spec.ts<br>api/capabilities/provision/cloudflare-queues.adapter.spec.ts |
| cloudflare | workers | read-worker | live read | api/capabilities/compute/cloudflare-workers.adapter.ts | A missing token names the field; Provider errors surface status and messages. | https://api.cloudflare.com/client/v4/accounts/{accountId}/workers/scripts | GET /inventory | port | API/data | api/capabilities/compute/cloudflare-workers.adapter.spec.ts |
| cloudflare | workers | invoke-worker | config-only | api/capabilities/compute/cloudflare-workers.adapter.ts | A missing token names the field; Provider errors surface status and messages. | https://api.cloudflare.com/client/v4/accounts/{accountId}/workers/scripts | GET /providers | port | API/data | api/capabilities/compute/cloudflare-workers.adapter.spec.ts |
| cloudflare | dns-cdn | read-zone | live read | api/capabilities/network/cloudflare-zones.adapter.ts | page/per_page; partially scoped zone lists are unioned; a missing token names the field. | https://api.cloudflare.com/client/v4/zones?account.id={accountId} | GET /inventory | port | API/data | api/capabilities/network/cloudflare-zones.adapter.spec.ts |
| cloudflare | dns-cdn | change-dns-record | config-only | api/capabilities/network/cloudflare-zones.adapter.ts | page/per_page; partially scoped zone lists are unioned; a missing token names the field. | https://api.cloudflare.com/client/v4/zones?account.id={accountId} | GET /providers | port | API/data | api/capabilities/network/cloudflare-zones.adapter.spec.ts |
| cloudflare | email-routing | send-email | write | api/notifications/cloudflare-email.adapter.ts | Unconfigured without the API token; endpoint and envelope are required and never guessed; a Worker answer without an id surfaces the body; a Worker error keeps its status. | Worker endpoint from cloudflareEmailEndpoint (no default host); Email Routing binding lives in the Worker | POST /notify | port | API/data | api/notifications/cloudflare-email.adapter.spec.ts |
| cloudflare | workers-logs | read-worker-logs | config-only | api/credentials/credential-capability.adapter.ts<br>api/credentials/stored-adapters.provider.ts | No specific adapter; Cloudflare monitoring is credential-only. | https://api.cloudflare.com/client/v4 | GET /providers | replace | API/data | api/providers/provider-registry.spec.ts |
| cloudflare | workers-ai | inventory | live read | api/capabilities/ai/cloudflare-workers-ai.adapter.ts | page/per_page; act needs a prompt; a model name is path-encoded; a missing response text is an error. Inventory: Workers AI model list. | https://api.cloudflare.com/client/v4/accounts/{accountId}/ai | GET /inventory | port | API/data | api/capabilities/ai/cloudflare-workers-ai.adapter.spec.ts |
| cloudflare | workers-ai | infer | write | api/capabilities/ai/cloudflare-workers-ai.adapter.ts | page/per_page; act needs a prompt; a model name is path-encoded; a missing response text is an error. | https://api.cloudflare.com/client/v4/accounts/{accountId}/ai | POST /act | port | API/data | api/capabilities/ai/cloudflare-workers-ai.adapter.spec.ts |
| cloudflare | vectorize | inventory | live read | api/capabilities/search/cloudflare-vectorize.adapter.ts | One page only; no baseline query/upsert/delete handler. Inventory: Vectorize index list. | https://api.cloudflare.com/client/v4/accounts/{accountId}/vectorize/v2/indexes | GET /inventory | port | API/data | api/providers/provider-registry.spec.ts |
| cloudflare | vectorize | query-index | config-only | api/capabilities/search/cloudflare-vectorize.adapter.ts | One page only; no baseline query/upsert/delete handler. | https://api.cloudflare.com/client/v4/accounts/{accountId}/vectorize/v2/indexes | GET /providers | port | API/data | api/providers/provider-registry.spec.ts |
| cloudflare | vectorize | upsert-vector | config-only | api/capabilities/search/cloudflare-vectorize.adapter.ts | One page only; no baseline query/upsert/delete handler. | https://api.cloudflare.com/client/v4/accounts/{accountId}/vectorize/v2/indexes | GET /providers | port | API/data | api/providers/provider-registry.spec.ts |
| cloudflare | vectorize | delete-vector | config-only | api/capabilities/search/cloudflare-vectorize.adapter.ts | One page only; no baseline query/upsert/delete handler. | https://api.cloudflare.com/client/v4/accounts/{accountId}/vectorize/v2/indexes | GET /providers | port | API/data | api/providers/provider-registry.spec.ts |

### oracle-cloud

Target catalog: 9 services. Baseline rows: 27.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| oracle-cloud | notifications | publish-message | write | api/notifications/oci-ons.adapter.ts | A 429 keeps its status for quota; a topic mismatch refuses to publish; a missing topic id names the field; an answer without messageId surfaces the body. | https://notification.{region}.oci.oraclecloud.com/20181201/topics/{topicId} | POST /notify | port | API/data | api/notifications/oci-ons.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | network | read-resource | live read | api/capabilities/network/oracle-cloud-vcn.adapter.ts | opc-next-page pagination; a malformed signature is a 401; a missing region names the field. | https://iaas.{region}.oraclecloud.com; https://network-load-balancer-api.{region}.oci.oraclecloud.com; https://bastion.{region}.oci.oraclecloud.com | GET /inventory | port | API/data | api/capabilities/network/oracle-cloud-vcn.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | autonomous-database | inventory | live read | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; no baseline connect/query/execute handler. Inventory: Autonomous Database list. | https://database.{region}.oraclecloud.com/20160918/autonomousDatabases | GET /inventory | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | autonomous-database | connect | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; no baseline connect/query/execute handler. | https://database.{region}.oraclecloud.com/20160918/autonomousDatabases | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | autonomous-database | query | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; no baseline connect/query/execute handler. | https://database.{region}.oraclecloud.com/20160918/autonomousDatabases | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | autonomous-database | execute | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; no baseline connect/query/execute handler. | https://database.{region}.oraclecloud.com/20160918/autonomousDatabases | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | mysql | inventory | live read | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; no baseline connect/query/execute handler. Inventory: MySQL DB system list. | https://mysql.{region}.ocp.oraclecloud.com/20190415/dbSystems | GET /inventory | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | mysql | connect | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; no baseline connect/query/execute handler. | https://mysql.{region}.ocp.oraclecloud.com/20190415/dbSystems | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | mysql | query | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; no baseline connect/query/execute handler. | https://mysql.{region}.ocp.oraclecloud.com/20190415/dbSystems | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | mysql | execute | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; no baseline connect/query/execute handler. | https://mysql.{region}.ocp.oraclecloud.com/20190415/dbSystems | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | nosql | inventory | live read | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; only the table kind can be provisioned; an unsupported kind is refused by name; a table name that could change DDL is refused. Inventory: NoSQL table list. | https://nosql.{region}.oci.oraclecloud.com/20190828/tables | GET /inventory | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | nosql | read-row | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; only the table kind can be provisioned; an unsupported kind is refused by name; a table name that could change DDL is refused. | https://nosql.{region}.oci.oraclecloud.com/20190828/tables | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | nosql | write-row | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; only the table kind can be provisioned; an unsupported kind is refused by name; a table name that could change DDL is refused. | https://nosql.{region}.oci.oraclecloud.com/20190828/tables | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | nosql | delete-row | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; only the table kind can be provisioned; an unsupported kind is refused by name; a table name that could change DDL is refused. | https://nosql.{region}.oci.oraclecloud.com/20190828/tables | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | nosql | verify-table (existing-table) | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; only the table kind can be provisioned; an unsupported kind is refused by name; a table name that could change DDL is refused. No baseline handler for this path step. | https://nosql.{region}.oci.oraclecloud.com/20190828/tables | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | nosql | issue-key (existing-table) | config-only | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; only the table kind can be provisioned; an unsupported kind is refused by name; a table name that could change DDL is refused. No baseline handler for this path step. | https://nosql.{region}.oci.oraclecloud.com/20190828/tables | GET /providers | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | nosql | provision-table-and-key (new-table) | provision | api/capabilities/database/oracle-cloud-databases.adapter.ts | opc-next-page; only the table kind can be provisioned; an unsupported kind is refused by name; a table name that could change DDL is refused. Resource provision exists; the key half has no baseline handler. | https://nosql.{region}.oci.oraclecloud.com/20190828/tables | POST /provision | port | API/data | api/capabilities/database/oracle-cloud-databases.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | object-storage | inventory | live read | api/capabilities/storage/oracle-cloud-buckets.adapter.ts | opc-next-page with limit; no baseline object read/write/delete handler. Inventory: Object Storage bucket list. | https://objectstorage.{region}.oraclecloud.com/n/{namespace}/b | GET /inventory | port | API/data | api/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | object-storage | read-object | config-only | api/capabilities/storage/oracle-cloud-buckets.adapter.ts | opc-next-page with limit; no baseline object read/write/delete handler. | https://objectstorage.{region}.oraclecloud.com/n/{namespace}/b | GET /providers | port | API/data | api/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | object-storage | write-object | config-only | api/capabilities/storage/oracle-cloud-buckets.adapter.ts | opc-next-page with limit; no baseline object read/write/delete handler. | https://objectstorage.{region}.oraclecloud.com/n/{namespace}/b | GET /providers | port | API/data | api/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | object-storage | delete-object | config-only | api/capabilities/storage/oracle-cloud-buckets.adapter.ts | opc-next-page with limit; no baseline object read/write/delete handler. | https://objectstorage.{region}.oraclecloud.com/n/{namespace}/b | GET /providers | port | API/data | api/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | object-storage | verify-bucket (existing-bucket) | config-only | api/capabilities/storage/oracle-cloud-buckets.adapter.ts | opc-next-page with limit; no baseline object read/write/delete handler. No baseline handler for this path step. | https://objectstorage.{region}.oraclecloud.com/n/{namespace}/b | GET /providers | port | API/data | api/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | object-storage | issue-key (existing-bucket) | config-only | api/capabilities/storage/oracle-cloud-buckets.adapter.ts | opc-next-page with limit; no baseline object read/write/delete handler. No baseline handler for this path step. | https://objectstorage.{region}.oraclecloud.com/n/{namespace}/b | GET /providers | port | API/data | api/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | object-storage | provision-bucket-and-key (new-bucket) | provision | api/capabilities/storage/oracle-cloud-buckets.adapter.ts | opc-next-page with limit; no baseline object read/write/delete handler. Resource provision exists; the key half has no baseline handler. | https://objectstorage.{region}.oraclecloud.com/n/{namespace}/b | POST /provision | port | API/data | api/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | block-storage | read-resource | live read | api/capabilities/storage/oracle-cloud-buckets.adapter.ts | opc-next-page; storage inventory stays available when boot-volume backup access is denied. | https://iaas.{region}.oraclecloud.com/20160918/volumes | GET /inventory | port | API/data | api/capabilities/storage/oracle-cloud-buckets.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | compute | read-instance | live read | api/capabilities/compute/oracle-cloud-instances.adapter.ts | opc-next-page; the Authorization header is a verifiable signature; a missing region names the field. | https://iaas.{region}.oraclecloud.com/20160918/instances | GET /inventory | port | API/data | api/capabilities/compute/oracle-cloud-instances.adapter.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |
| oracle-cloud | monitoring | read-resource | live read | api/capabilities/monitoring/oracle-cloud-alarms.adapter.ts<br>api/capabilities/monitoring/oracle-cloud-costs.ts | opc-next-page; inventory stays available when the billing request is denied. | https://telemetry.{region}.oci.oraclecloud.com; https://logging.{region}.oci.oraclecloud.com; https://usageapi.{region}.oci.oraclecloud.com | GET /inventory | port | API/data | api/capabilities/monitoring/oracle-cloud-alarms.adapter.spec.ts<br>api/capabilities/monitoring/oracle-cloud-costs.spec.ts<br>api-test/contract/oracle-cloud.contract.spec.ts |

### vercel

Target catalog: 3 services. Baseline rows: 4.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| vercel | deployments | read-deployment | live read | api/capabilities/compute/vercel-deployments.adapter.ts | limit/until cursor with a repeat guard; an account without its token fails before any request. | https://api.vercel.com/v6/deployments | GET /inventory | port | API/data | api/capabilities/compute/vercel-deployments.adapter.spec.ts<br>api-test/contract/vercel.contract.spec.ts |
| vercel | deployments | trigger-approved-deployment | config-only | api/capabilities/compute/vercel-deployments.adapter.ts | limit/until cursor with a repeat guard; an account without its token fails before any request. | https://api.vercel.com/v6/deployments | GET /providers | port | API/data | api/capabilities/compute/vercel-deployments.adapter.spec.ts<br>api-test/contract/vercel.contract.spec.ts |
| vercel | notifications | read-notification-configuration | config-only | api/credentials/credential-capability.adapter.ts<br>api/credentials/stored-adapters.provider.ts | No Vercel notification adapter in the baseline (Cloudflare, OCI ONS and Resend only). | https://api.vercel.com | GET /providers | replace | API/data | api/providers/provider-registry.spec.ts |
| vercel | observability | read-observations | config-only | api/credentials/credential-capability.adapter.ts<br>api/credentials/stored-adapters.provider.ts | No Vercel monitoring adapter in the baseline. | https://api.vercel.com | GET /providers | replace | API/data | api/providers/provider-registry.spec.ts |

### firecrawl

Target catalog: 2 services. Baseline rows: 4.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| firecrawl | search | inventory | live read | api/capabilities/search/firecrawl-search.adapter.ts<br>api/quotas/collectors/firecrawl.collector.ts | A success:false body with a 200 status is an error; limit is 1-100; a query is required; a wrong key is a 401 for inventory and act. Inventory: Team credit usage. Free plan: verified 1,000 credits per live billing period. | https://api.firecrawl.dev/v2; usage https://api.firecrawl.dev/v2/team/credit-usage | GET /inventory | port | API/data | api/capabilities/search/firecrawl-search.adapter.spec.ts<br>api-test/contract/firecrawl.contract.spec.ts<br>api/quotas/collectors/firecrawl.collector.spec.ts |
| firecrawl | search | search-web | live read | api/capabilities/search/firecrawl-search.adapter.ts<br>api/quotas/collectors/firecrawl.collector.ts | A success:false body with a 200 status is an error; limit is 1-100; a query is required; a wrong key is a 401 for inventory and act. Free plan: verified 1,000 credits per live billing period. | https://api.firecrawl.dev/v2; usage https://api.firecrawl.dev/v2/team/credit-usage | POST /act | port | API/data | api/capabilities/search/firecrawl-search.adapter.spec.ts<br>api-test/contract/firecrawl.contract.spec.ts<br>api/quotas/collectors/firecrawl.collector.spec.ts |
| firecrawl | search | credit-usage | collector | api/quotas/collectors/firecrawl.collector.ts | A success:false body with a 200 status is an error; limit is 1-100; a query is required; a wrong key is a 401 for inventory and act. Free plan: verified 1,000 credits per live billing period. | https://api.firecrawl.dev/v2; usage https://api.firecrawl.dev/v2/team/credit-usage | GET /sample-quotas, GET /quotas | port | API/data | api/quotas/collectors/firecrawl.collector.spec.ts |
| firecrawl | agent | extract-web-data | config-only | api/credentials/credential-capability.adapter.ts<br>api/credentials/stored-adapters.provider.ts | No Firecrawl agent adapter in the baseline; the AI capability is credential-only. | https://api.firecrawl.dev/v2 | GET /providers | replace | API/data | api/providers/provider-registry.spec.ts |

### context7

Target catalog: 1 services. Baseline rows: 3.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| context7 | documentation | inventory | live read | api/capabilities/ai/context7-ai.adapter.ts<br>api/quotas/collectors/context7.collector.ts<br>api/capabilities/ai/context7-usage.ts | A 404 no_documentation_found returns an empty result; a query is capped at 4096 chars; 15s timeout; redirects are refused; an unavailable usage endpoint leaves headroom unknown. Inventory: Teamspace list + usage headroom. Free plan: verified 1,000 requests in a live monthly window, shared by a verified teamspace. | https://context7.com/api (v3/search, v2/usage, v2/teamspaces) | GET /inventory | port | API/data | api/capabilities/ai/context7-ai.adapter.spec.ts<br>api-test/contract/context7.contract.spec.ts<br>api/quotas/provider-allowances.spec.ts |
| context7 | documentation | search-documentation | live read | api/capabilities/ai/context7-ai.adapter.ts<br>api/quotas/collectors/context7.collector.ts<br>api/capabilities/ai/context7-usage.ts | A 404 no_documentation_found returns an empty result; a query is capped at 4096 chars; 15s timeout; redirects are refused; an unavailable usage endpoint leaves headroom unknown. Free plan: verified 1,000 requests in a live monthly window, shared by a verified teamspace. | https://context7.com/api (v3/search, v2/usage, v2/teamspaces) | POST /act | port | API/data | api/capabilities/ai/context7-ai.adapter.spec.ts<br>api-test/contract/context7.contract.spec.ts<br>api/quotas/provider-allowances.spec.ts |
| context7 | documentation | usage (collector) | collector | api/quotas/collectors/context7.collector.ts | A 404 no_documentation_found returns an empty result; a query is capped at 4096 chars; 15s timeout; redirects are refused; an unavailable usage endpoint leaves headroom unknown. Free plan: verified 1,000 requests in a live monthly window, shared by a verified teamspace. | https://context7.com/api (v3/search, v2/usage, v2/teamspaces) | GET /sample-quotas, GET /quotas | port | API/data | api/quotas/provider-allowances.spec.ts |

### neon

Target catalog: 1 services. Baseline rows: 4.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| neon | postgres | inventory | live read | api/capabilities/database/neon.adapter.ts | pagination.cursor with limit=400 and a repeat guard; a missing token names the field; a Provider error surfaces status and message. Inventory: Project list. | https://console.neon.tech/api/v2/projects | GET /inventory | port | API/data | api/capabilities/database/neon.adapter.spec.ts<br>api-test/contract/neon.contract.spec.ts |
| neon | postgres | connect | config-only | api/capabilities/database/neon.adapter.ts | pagination.cursor with limit=400 and a repeat guard; a missing token names the field; a Provider error surfaces status and message. | https://console.neon.tech/api/v2/projects | GET /providers | port | API/data | api/capabilities/database/neon.adapter.spec.ts<br>api-test/contract/neon.contract.spec.ts |
| neon | postgres | query | config-only | api/capabilities/database/neon.adapter.ts | pagination.cursor with limit=400 and a repeat guard; a missing token names the field; a Provider error surfaces status and message. | https://console.neon.tech/api/v2/projects | GET /providers | port | API/data | api/capabilities/database/neon.adapter.spec.ts<br>api-test/contract/neon.contract.spec.ts |
| neon | postgres | execute | config-only | api/capabilities/database/neon.adapter.ts | pagination.cursor with limit=400 and a repeat guard; a missing token names the field; a Provider error surfaces status and message. | https://console.neon.tech/api/v2/projects | GET /providers | port | API/data | api/capabilities/database/neon.adapter.spec.ts<br>api-test/contract/neon.contract.spec.ts |

### supabase

Target catalog: 3 services. Baseline rows: 13.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| supabase | postgres | inventory | live read | api/capabilities/database/supabase.adapter.ts | A missing token names the field; a Provider error surfaces status and message. Inventory: Project list. | https://api.supabase.com/v1/projects | GET /inventory | port | API/data | api/capabilities/database/supabase.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | postgres | connect | config-only | api/capabilities/database/supabase.adapter.ts | A missing token names the field; a Provider error surfaces status and message. | https://api.supabase.com/v1/projects | GET /providers | port | API/data | api/capabilities/database/supabase.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | postgres | query | config-only | api/capabilities/database/supabase.adapter.ts | A missing token names the field; a Provider error surfaces status and message. | https://api.supabase.com/v1/projects | GET /providers | port | API/data | api/capabilities/database/supabase.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | postgres | execute | config-only | api/capabilities/database/supabase.adapter.ts | A missing token names the field; a Provider error surfaces status and message. | https://api.supabase.com/v1/projects | GET /providers | port | API/data | api/capabilities/database/supabase.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | storage | inventory | live read | api/capabilities/storage/supabase-buckets.adapter.ts | The storage service key is optional; a project-scoped surface 401s on a bad token; provisionConfigured is false when credentials are missing. Inventory: Storage bucket list. | https://api.supabase.com/v1; data plane https://{projectRef}.supabase.co/storage/v1/bucket | GET /inventory | port | API/data | api/capabilities/storage/supabase-buckets.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | storage | read-object | config-only | api/capabilities/storage/supabase-buckets.adapter.ts | The storage service key is optional; a project-scoped surface 401s on a bad token; provisionConfigured is false when credentials are missing. | https://api.supabase.com/v1; data plane https://{projectRef}.supabase.co/storage/v1/bucket | GET /providers | port | API/data | api/capabilities/storage/supabase-buckets.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | storage | write-object | config-only | api/capabilities/storage/supabase-buckets.adapter.ts | The storage service key is optional; a project-scoped surface 401s on a bad token; provisionConfigured is false when credentials are missing. | https://api.supabase.com/v1; data plane https://{projectRef}.supabase.co/storage/v1/bucket | GET /providers | port | API/data | api/capabilities/storage/supabase-buckets.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | storage | delete-object | config-only | api/capabilities/storage/supabase-buckets.adapter.ts | The storage service key is optional; a project-scoped surface 401s on a bad token; provisionConfigured is false when credentials are missing. | https://api.supabase.com/v1; data plane https://{projectRef}.supabase.co/storage/v1/bucket | GET /providers | port | API/data | api/capabilities/storage/supabase-buckets.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | storage | verify-bucket (existing-bucket) | config-only | api/capabilities/storage/supabase-buckets.adapter.ts | The storage service key is optional; a project-scoped surface 401s on a bad token; provisionConfigured is false when credentials are missing. No baseline handler for this path step. | https://api.supabase.com/v1; data plane https://{projectRef}.supabase.co/storage/v1/bucket | GET /providers | port | API/data | api/capabilities/storage/supabase-buckets.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | storage | issue-key (existing-bucket) | config-only | api/capabilities/storage/supabase-buckets.adapter.ts | The storage service key is optional; a project-scoped surface 401s on a bad token; provisionConfigured is false when credentials are missing. No baseline handler for this path step. | https://api.supabase.com/v1; data plane https://{projectRef}.supabase.co/storage/v1/bucket | GET /providers | port | API/data | api/capabilities/storage/supabase-buckets.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | storage | provision-bucket-and-key (new-bucket) | provision | api/capabilities/storage/supabase-buckets.adapter.ts | The storage service key is optional; a project-scoped surface 401s on a bad token; provisionConfigured is false when credentials are missing. Resource provision exists; the key half has no baseline handler. | https://api.supabase.com/v1; data plane https://{projectRef}.supabase.co/storage/v1/bucket | POST /provision | port | API/data | api/capabilities/storage/supabase-buckets.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | edge-functions | inventory | live read | api/capabilities/compute/supabase-edge-functions.adapter.ts | A missing token names the field; a Provider error surfaces status and message. Inventory: Edge function list. | https://api.supabase.com/v1/projects/{ref}/functions | GET /inventory | port | API/data | api/capabilities/compute/supabase-edge-functions.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |
| supabase | edge-functions | invoke-function | config-only | api/capabilities/compute/supabase-edge-functions.adapter.ts | A missing token names the field; a Provider error surfaces status and message. | https://api.supabase.com/v1/projects/{ref}/functions | GET /providers | port | API/data | api/capabilities/compute/supabase-edge-functions.adapter.spec.ts<br>api-test/contract/supabase.contract.spec.ts |

### turso

Target catalog: 1 services. Baseline rows: 3.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| turso | database | inventory | live read | api/capabilities/database/turso.adapter.ts | A 403 on usage leaves headroom unknown; one unknown organization makes the whole headroom unknown. Inventory: Organization database list. | https://api.turso.tech/v1/organizations | GET /inventory | port | API/data | api/capabilities/database/turso.adapter.spec.ts<br>api-test/contract/turso.contract.spec.ts |
| turso | database | query | config-only | api/capabilities/database/turso.adapter.ts | A 403 on usage leaves headroom unknown; one unknown organization makes the whole headroom unknown. | https://api.turso.tech/v1/organizations | GET /providers | port | API/data | api/capabilities/database/turso.adapter.spec.ts<br>api-test/contract/turso.contract.spec.ts |
| turso | database | execute | config-only | api/capabilities/database/turso.adapter.ts | A 403 on usage leaves headroom unknown; one unknown organization makes the whole headroom unknown. | https://api.turso.tech/v1/organizations | GET /providers | port | API/data | api/capabilities/database/turso.adapter.spec.ts<br>api-test/contract/turso.contract.spec.ts |

### upstash

Target catalog: 3 services. Baseline rows: 11.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| upstash | redis | inventory | live read | api/capabilities/cache/upstash-redis.adapter.ts<br>api/quotas/collectors/upstash.collector.ts | The management API uses Basic auth (email + API key); the Redis REST data plane uses Bearer; a non-Upstash host is refused before the token is sent; a 200 with an error field is an error. Inventory: Redis database list. Free Redis: 10 GB bandwidth per month per database. | https://api.upstash.com/v2; data plane https://{database}.upstash.io | GET /inventory | port | API/data | api/capabilities/cache/upstash-redis.adapter.spec.ts<br>api-test/contract/upstash.contract.spec.ts<br>api/quotas/collectors/upstash.collector.spec.ts |
| upstash | redis | read-entry | live read | api/capabilities/cache/upstash-redis.adapter.ts<br>api/quotas/collectors/upstash.collector.ts | The management API uses Basic auth (email + API key); the Redis REST data plane uses Bearer; a non-Upstash host is refused before the token is sent; a 200 with an error field is an error. Free Redis: 10 GB bandwidth per month per database. | https://api.upstash.com/v2; data plane https://{database}.upstash.io | POST /act | port | API/data | api/capabilities/cache/upstash-redis.adapter.spec.ts<br>api-test/contract/upstash.contract.spec.ts<br>api/quotas/collectors/upstash.collector.spec.ts |
| upstash | redis | write-entry | write | api/capabilities/cache/upstash-redis.adapter.ts<br>api/quotas/collectors/upstash.collector.ts | The management API uses Basic auth (email + API key); the Redis REST data plane uses Bearer; a non-Upstash host is refused before the token is sent; a 200 with an error field is an error. Free Redis: 10 GB bandwidth per month per database. | https://api.upstash.com/v2; data plane https://{database}.upstash.io | POST /act | port | API/data | api/capabilities/cache/upstash-redis.adapter.spec.ts<br>api-test/contract/upstash.contract.spec.ts<br>api/quotas/collectors/upstash.collector.spec.ts |
| upstash | redis | delete-entry | write | api/capabilities/cache/upstash-redis.adapter.ts<br>api/quotas/collectors/upstash.collector.ts | The management API uses Basic auth (email + API key); the Redis REST data plane uses Bearer; a non-Upstash host is refused before the token is sent; a 200 with an error field is an error. Free Redis: 10 GB bandwidth per month per database. | https://api.upstash.com/v2; data plane https://{database}.upstash.io | POST /act | port | API/data | api/capabilities/cache/upstash-redis.adapter.spec.ts<br>api-test/contract/upstash.contract.spec.ts<br>api/quotas/collectors/upstash.collector.spec.ts |
| upstash | redis | bandwidth (collector) | collector | api/quotas/collectors/upstash.collector.ts | The management API uses Basic auth (email + API key); the Redis REST data plane uses Bearer; a non-Upstash host is refused before the token is sent; a 200 with an error field is an error. Free Redis: 10 GB bandwidth per month per database. | https://api.upstash.com/v2; data plane https://{database}.upstash.io | GET /sample-quotas, GET /quotas | port | API/data | api/quotas/collectors/upstash.collector.spec.ts |
| upstash | qstash | inventory | live read | api/capabilities/queue/upstash-qstash.adapter.ts | Basic auth from email and API key; a missing credential names the field. Inventory: QStash user list. | https://api.upstash.com/v2/qstash/users | GET /inventory | port | API/data | api/capabilities/queue/upstash-qstash.adapter.spec.ts<br>api-test/contract/upstash.contract.spec.ts |
| upstash | qstash | publish-message | config-only | api/capabilities/queue/upstash-qstash.adapter.ts | Basic auth from email and API key; a missing credential names the field. | https://api.upstash.com/v2/qstash/users | GET /providers | port | API/data | api/capabilities/queue/upstash-qstash.adapter.spec.ts<br>api-test/contract/upstash.contract.spec.ts |
| upstash | vector | inventory | live read | api/capabilities/search/upstash-vector.adapter.ts | Basic auth; one list page; no baseline query/upsert/delete handler. Inventory: Vector index list. | https://api.upstash.com/v2/vector/index | GET /inventory | port | API/data | api/providers/provider-registry.spec.ts |
| upstash | vector | query-index | config-only | api/capabilities/search/upstash-vector.adapter.ts | Basic auth; one list page; no baseline query/upsert/delete handler. | https://api.upstash.com/v2/vector/index | GET /providers | port | API/data | api/providers/provider-registry.spec.ts |
| upstash | vector | upsert-vector | config-only | api/capabilities/search/upstash-vector.adapter.ts | Basic auth; one list page; no baseline query/upsert/delete handler. | https://api.upstash.com/v2/vector/index | GET /providers | port | API/data | api/providers/provider-registry.spec.ts |
| upstash | vector | delete-vector | config-only | api/capabilities/search/upstash-vector.adapter.ts | Basic auth; one list page; no baseline query/upsert/delete handler. | https://api.upstash.com/v2/vector/index | GET /providers | port | API/data | api/providers/provider-registry.spec.ts |

### resend

Target catalog: 1 services. Baseline rows: 2.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| resend | email | send-email (single-native, balanced-control) | write | api/notifications/resend.adapter.ts<br>api/quotas/collectors/resend.collector.ts | A disallowed recipient is a 403; a missing envelope names from and to; a 429 keeps its status for quota. Free plan: verified daily 100 and monthly 3,000 emails. | https://api.resend.com/emails; usage https://api.resend.com/usage | POST /notify | port | API/data | api/notifications/resend.adapter.spec.ts<br>api-test/contract/resend.contract.spec.ts<br>api/quotas/provider-allowances.spec.ts |
| resend | email | usage (collector) | collector | api/quotas/collectors/resend.collector.ts | A disallowed recipient is a 403; a missing envelope names from and to; a 429 keeps its status for quota. Free plan: verified daily 100 and monthly 3,000 emails. | https://api.resend.com/emails; usage https://api.resend.com/usage | GET /sample-quotas, GET /quotas | port | API/data | api/quotas/provider-allowances.spec.ts |

### aws

Target catalog: 6 services. Baseline rows: 15.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| aws | ec2 | inventory | live read | api/capabilities/cloud-inventory/aws.adapter.ts | NextToken pagination with a repeat guard; partial results keep successful types and warn; a 401/403 message when every type fails. Inventory: Cloud Control list (compute scope: EC2 instances, Lambda functions). | AWS Cloud Control API via @aws-sdk/client-cloudcontrol (SigV4, region from awsRegion) | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | ec2 | read-instance | live read | api/capabilities/cloud-inventory/aws.adapter.ts | NextToken pagination with a repeat guard; partial results keep successful types and warn; a 401/403 message when every type fails. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol (SigV4, region from awsRegion) | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | lambda | invoke-function | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists functions only; no baseline invoke handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | s3 | inventory | live read | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists buckets only; no baseline object read/write/delete handler. Inventory: Cloud Control list (storage scope: S3 buckets, EBS volumes). | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | s3 | read-object | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists buckets only; no baseline object read/write/delete handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | s3 | write-object | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists buckets only; no baseline object read/write/delete handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | s3 | delete-object | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists buckets only; no baseline object read/write/delete handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | ebs | read-volume | live read | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists volumes only. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | rds | inventory | live read | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists DB instances only; no baseline connect/query/execute handler. Inventory: Cloud Control list (database scope: RDS instances, DynamoDB tables). | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | rds | connect | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists DB instances only; no baseline connect/query/execute handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | rds | query | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists DB instances only; no baseline connect/query/execute handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | rds | execute | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists DB instances only; no baseline connect/query/execute handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | dynamodb | read-item | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists tables only; no baseline item handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | dynamodb | write-item | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists tables only; no baseline item handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| aws | dynamodb | delete-item | config-only | api/capabilities/cloud-inventory/aws.adapter.ts | Inventory lists tables only; no baseline item handler. | AWS Cloud Control API via @aws-sdk/client-cloudcontrol | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |

### google-cloud

Target catalog: 13 services. Baseline rows: 29.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| google-cloud | compute-engine | inventory | live read | api/capabilities/cloud-inventory/google.adapter.ts | JWT-bearer service-account token; pageToken with a repeat guard; an invalid private key is named; only inventory fields are projected. Inventory: Cloud Asset Inventory (compute scope: Compute instances, Cloud Run services/jobs, Cloud Functions). | https://cloudasset.googleapis.com/v1/projects/{project}/assets; token https://oauth2.googleapis.com/token | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | compute-engine | read-instance | live read | api/capabilities/cloud-inventory/google.adapter.ts | JWT-bearer service-account token; pageToken with a repeat guard; an invalid private key is named; only inventory fields are projected. | https://cloudasset.googleapis.com/v1/projects/{project}/assets; token https://oauth2.googleapis.com/token | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-run | invoke-service | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists Run services and jobs only; no baseline invoke/run handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-run | run-job | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists Run services and jobs only; no baseline invoke/run handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-functions | invoke-function | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists functions only; no baseline invoke handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-storage | inventory | live read | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists buckets only; no baseline object read/write/delete handler. Inventory: Cloud Asset Inventory (storage scope: GCS buckets, persistent disks). | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-storage | read-object | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists buckets only; no baseline object read/write/delete handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-storage | write-object | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists buckets only; no baseline object read/write/delete handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-storage | delete-object | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists buckets only; no baseline object read/write/delete handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | persistent-disk | read-disk | live read | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists disks only. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-sql | inventory | live read | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists SQL instances only; no baseline connect/query/execute handler. Inventory: Cloud Asset Inventory (database scope: Cloud SQL, Firestore, Spanner). | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-sql | connect | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists SQL instances only; no baseline connect/query/execute handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-sql | query | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists SQL instances only; no baseline connect/query/execute handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-sql | execute | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists SQL instances only; no baseline connect/query/execute handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | firestore | read-document | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists databases only; no baseline document handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | firestore | write-document | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists databases only; no baseline document handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | firestore | delete-document | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists databases only; no baseline document handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | spanner | query | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists instances only; no baseline query/execute handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | spanner | execute | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists instances only; no baseline query/execute handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | pubsub | inventory | live read | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists topics and subscriptions only; no baseline publish/read handler. Inventory: Cloud Asset Inventory (queue scope: Pub/Sub topics/subscriptions, Cloud Tasks queues). | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | pubsub | publish-message | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists topics and subscriptions only; no baseline publish/read handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | pubsub | read-message | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists topics and subscriptions only; no baseline publish/read handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-tasks | enqueue-task | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists queues only; no baseline enqueue handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | vertex-ai | inventory | live read | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists endpoints and models only; no baseline inference handler. Inventory: Cloud Asset Inventory (ai scope: Vertex endpoints, models, indexes). | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | vertex-ai | infer | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists endpoints and models only; no baseline inference handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-monitoring | inventory | live read | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists alert policies, dashboards and uptime checks; metric reads are not implemented. Inventory: Cloud Asset Inventory (monitoring scope: alert policies, dashboards, uptime checks, log buckets). | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-monitoring | read-resource | live read | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists alert policies, dashboards and uptime checks; metric reads are not implemented. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-monitoring | read-metrics | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists alert policies, dashboards and uptime checks; metric reads are not implemented. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| google-cloud | cloud-logging | read-logs | config-only | api/capabilities/cloud-inventory/google.adapter.ts | Inventory lists log buckets only; no baseline log read handler. | https://cloudasset.googleapis.com/v1/projects/{project}/assets | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |

### azure

Target catalog: 6 services. Baseline rows: 10.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| azure | app-service | inventory | live read | api/capabilities/cloud-inventory/azure.adapter.ts | nextLink must stay on the subscription resource list; the OAuth error body never surfaces; service-principal token. Inventory: ARM resource list (compute scope: web apps, plans, VMs, container apps). | https://management.azure.com/subscriptions/{subscriptionId}/resources; token https://login.microsoftonline.com/{tenantId}/oauth2/token | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| azure | app-service | read-app | live read | api/capabilities/cloud-inventory/azure.adapter.ts | nextLink must stay on the subscription resource list; the OAuth error body never surfaces; service-principal token. | https://management.azure.com/subscriptions/{subscriptionId}/resources; token https://login.microsoftonline.com/{tenantId}/oauth2/token | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| azure | app-service | invoke-app | config-only | api/capabilities/cloud-inventory/azure.adapter.ts | nextLink must stay on the subscription resource list; the OAuth error body never surfaces; service-principal token. | https://management.azure.com/subscriptions/{subscriptionId}/resources; token https://login.microsoftonline.com/{tenantId}/oauth2/token | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| azure | functions | invoke-function | config-only | api/capabilities/cloud-inventory/azure.adapter.ts | Inventory lists function apps only; no baseline invoke handler. | https://management.azure.com/subscriptions/{subscriptionId}/resources | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| azure | virtual-machines | read-instance | live read | api/capabilities/cloud-inventory/azure.adapter.ts | Inventory lists virtual machines only. | https://management.azure.com/subscriptions/{subscriptionId}/resources | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| azure | container-apps | read-app | live read | api/capabilities/cloud-inventory/azure.adapter.ts | Inventory lists container apps only. | https://management.azure.com/subscriptions/{subscriptionId}/resources | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| azure | container-apps | invoke-app | config-only | api/capabilities/cloud-inventory/azure.adapter.ts | Inventory lists container apps only. | https://management.azure.com/subscriptions/{subscriptionId}/resources | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| azure | openai | infer | config-only | api/capabilities/cloud-inventory/azure.adapter.ts | Inventory lists cognitive accounts only; no baseline inference handler. | https://management.azure.com/subscriptions/{subscriptionId}/resources | GET /providers | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| azure | ai-services | inventory | live read | api/capabilities/cloud-inventory/azure.adapter.ts | Inventory lists cognitive accounts and ML workspaces. Inventory: ARM resource list (ai scope: cognitive accounts, ML workspaces). | https://management.azure.com/subscriptions/{subscriptionId}/resources | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |
| azure | ai-services | read-resource | live read | api/capabilities/cloud-inventory/azure.adapter.ts | Inventory lists cognitive accounts and ML workspaces. | https://management.azure.com/subscriptions/{subscriptionId}/resources | GET /inventory | port | API/data | api/capabilities/cloud-inventory/cloud-inventory.spec.ts |

### github

Target catalog: 1 services. Baseline rows: 4.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| github | actions | inventory | live read | api/capabilities/compute/github-actions.adapter.ts | page/per_page=100 with total_count; an unknown token is a 401; only admin repositories are read; x-github-api-version is pinned. Inventory: Workflow list per admin repository. | https://api.github.com | GET /inventory | port | API/data | api/capabilities/compute/github-actions.adapter.spec.ts<br>api-test/contract/github.contract.spec.ts |
| github | actions | read-run | config-only | api/capabilities/compute/github-actions.adapter.ts | page/per_page=100 with total_count; an unknown token is a 401; only admin repositories are read; x-github-api-version is pinned. | https://api.github.com | GET /providers | port | API/data | api/capabilities/compute/github-actions.adapter.spec.ts<br>api-test/contract/github.contract.spec.ts |
| github | actions | dispatch-approved-workflow | config-only | api/capabilities/compute/github-actions.adapter.ts | page/per_page=100 with total_count; an unknown token is a 401; only admin repositories are read; x-github-api-version is pinned. | https://api.github.com | GET /providers | port | API/data | api/capabilities/compute/github-actions.adapter.spec.ts<br>api-test/contract/github.contract.spec.ts |
| github | actions | verify-access | verify | api/capabilities/compute/github-actions.adapter.ts | page/per_page=100 with total_count; an unknown token is a 401; only admin repositories are read; x-github-api-version is pinned. | https://api.github.com | POST /credential-verifications | port | API/data | api/capabilities/compute/github-actions.adapter.spec.ts |

### grafana-cloud

Target catalog: 1 services. Baseline rows: 4.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| grafana-cloud | stacks | inventory | live read | api/capabilities/monitoring/grafana-cloud.adapter.ts | No pageSize parameter (the real endpoint answers 409); a wrong token is a 401; a token cannot read another organization. Inventory: Organization stack list. | https://grafana.com/api | GET /inventory | port | API/data | api/capabilities/monitoring/grafana-cloud.adapter.spec.ts<br>api-test/contract/grafana-cloud.contract.spec.ts |
| grafana-cloud | stacks | read-metrics | config-only | api/capabilities/monitoring/grafana-cloud.adapter.ts | No pageSize parameter (the real endpoint answers 409); a wrong token is a 401; a token cannot read another organization. | https://grafana.com/api | GET /providers | port | API/data | api/capabilities/monitoring/grafana-cloud.adapter.spec.ts<br>api-test/contract/grafana-cloud.contract.spec.ts |
| grafana-cloud | stacks | read-logs | config-only | api/capabilities/monitoring/grafana-cloud.adapter.ts | No pageSize parameter (the real endpoint answers 409); a wrong token is a 401; a token cannot read another organization. | https://grafana.com/api | GET /providers | port | API/data | api/capabilities/monitoring/grafana-cloud.adapter.spec.ts<br>api-test/contract/grafana-cloud.contract.spec.ts |
| grafana-cloud | stacks | read-traces | config-only | api/capabilities/monitoring/grafana-cloud.adapter.ts | No pageSize parameter (the real endpoint answers 409); a wrong token is a 401; a token cannot read another organization. | https://grafana.com/api | GET /providers | port | API/data | api/capabilities/monitoring/grafana-cloud.adapter.spec.ts<br>api-test/contract/grafana-cloud.contract.spec.ts |

### mongodb-atlas

Target catalog: 1 services. Baseline rows: 4.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mongodb-atlas | database | inventory | live read | api/capabilities/database/mongodb-atlas.adapter.ts<br>api/capabilities/database/digest.ts | Digest challenge answered; pageNum/itemsPerPage=500; each Account reads its own Credentials. Inventory: Cluster list per project. | https://cloud.mongodb.com/api/atlas/v2 | GET /inventory | port | API/data | api/capabilities/database/mongodb-atlas.adapter.spec.ts<br>api-test/contract/mongodb-atlas.contract.spec.ts |
| mongodb-atlas | database | connect | config-only | api/capabilities/database/mongodb-atlas.adapter.ts<br>api/capabilities/database/digest.ts | Digest challenge answered; pageNum/itemsPerPage=500; each Account reads its own Credentials. | https://cloud.mongodb.com/api/atlas/v2 | GET /providers | port | API/data | api/capabilities/database/mongodb-atlas.adapter.spec.ts<br>api-test/contract/mongodb-atlas.contract.spec.ts |
| mongodb-atlas | database | query | config-only | api/capabilities/database/mongodb-atlas.adapter.ts<br>api/capabilities/database/digest.ts | Digest challenge answered; pageNum/itemsPerPage=500; each Account reads its own Credentials. | https://cloud.mongodb.com/api/atlas/v2 | GET /providers | port | API/data | api/capabilities/database/mongodb-atlas.adapter.spec.ts<br>api-test/contract/mongodb-atlas.contract.spec.ts |
| mongodb-atlas | database | execute | config-only | api/capabilities/database/mongodb-atlas.adapter.ts<br>api/capabilities/database/digest.ts | Digest challenge answered; pageNum/itemsPerPage=500; each Account reads its own Credentials. | https://cloud.mongodb.com/api/atlas/v2 | GET /providers | port | API/data | api/capabilities/database/mongodb-atlas.adapter.spec.ts<br>api-test/contract/mongodb-atlas.contract.spec.ts |

### sentry

Target catalog: 1 services. Baseline rows: 4.

| provider | service | operation | status | evidence path (code) | known errors | URL / entitlement | tested route | disposition | owner | test |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sentry | projects | inventory | live read | api/capabilities/monitoring/sentry.adapter.ts | Link-header pagination with per_page=100; a wrong token is a 401. Inventory: Project list per organization. | https://sentry.io/api/0 | GET /inventory | port | API/data | api/capabilities/monitoring/sentry.adapter.spec.ts<br>api-test/contract/sentry.contract.spec.ts |
| sentry | projects | read-issues | config-only | api/capabilities/monitoring/sentry.adapter.ts | Link-header pagination with per_page=100; a wrong token is a 401. | https://sentry.io/api/0 | GET /providers | port | API/data | api/capabilities/monitoring/sentry.adapter.spec.ts<br>api-test/contract/sentry.contract.spec.ts |
| sentry | projects | read-events | config-only | api/capabilities/monitoring/sentry.adapter.ts | Link-header pagination with per_page=100; a wrong token is a 401. | https://sentry.io/api/0 | GET /providers | port | API/data | api/capabilities/monitoring/sentry.adapter.spec.ts<br>api-test/contract/sentry.contract.spec.ts |
| sentry | projects | ingest-event | config-only | api/capabilities/monitoring/sentry.adapter.ts | Link-header pagination with per_page=100; a wrong token is a 401. | https://sentry.io/api/0 | GET /providers | port | API/data | api/capabilities/monitoring/sentry.adapter.spec.ts<br>api-test/contract/sentry.contract.spec.ts |

## Grants and Flow issuance

Every row here is a grant or issuance surface that authorizes operations above. Status uses the same vocabulary as the matrix: grant when the baseline implements issuance, config-only when only policy and credentials exist. Policy state comes from policies.yaml.

| Grant | Scope | Status | Evidence (code) | Test | Disposition | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| R2 native key | cloudflare.r2.single-native (enabled; new-bucket disabled) | grant | api/access-keys/r2-access.ts; api/access-keys/key-issuance-scope.ts | api/access-keys/r2-access.spec.ts; api-test/flows.e2e-spec.ts | replace | API/data |
| Gateway search key | firecrawl.search.balanced-control (enabled) | grant | api/access-keys/key-issuance-scope.ts; api/access-keys/access-keys.controller.ts | api-test/flows.e2e-spec.ts; api-test/flow-policy.e2e-spec.ts | port | API/data |
| Gateway documentation key | context7.documentation.balanced-control (enabled) | grant | api/access-keys/key-issuance-scope.ts; api/access-keys/access-keys.controller.ts | api-test/flows.e2e-spec.ts; api-test/flow-policy.e2e-spec.ts | port | API/data |
| Balanced email key | resend.email.balanced-control (disabled) | config-only | policy/catalog.yaml; api/flows/flow-policy.ts | api-test/flow-policy.e2e-spec.ts | port | API/data |
| MCP remote OAuth grant | mcp.remote-oauth (enabled) | grant | mcp/remote/worker.ts; api/mcp-access/mcp-access.controller.ts; api/mcp-access/mcp-policy.ts | mcp-test/remote-oauth.test.ts; api-test/flow-policy.e2e-spec.ts | port | API/data |
| AI inference key | ai.inference (disabled) | config-only | policy/catalog.yaml; api/flows/flow-policy.ts | api-test/flow-policy.e2e-spec.ts | port | API/data |
| Access-key lifecycle | issue, rotate, revoke for every stored key | grant | api/access-keys/key-lifecycle.ts; api/access-keys/access-key-store.ts | api-test/flows.e2e-spec.ts | port | API/data |

MCP act permission map (api/mcp-access/mcp-policy.ts): firecrawl:search read; context7:ai read; cloudflare:ai write; cloudflare:notifications write; oracle-cloud:notifications write; resend:notifications write; cloudflare:cache write (get read, put write, delete delete); upstash:cache get read, set write, delete delete. Any other provider/capability has no MCP act permission.

## API cursors

Pagination actually implemented at the baseline. Every cursor loop has a repeat guard or a total-based stop; the guard matters because a Provider that repeats a cursor would otherwise loop forever.

| Provider | Source | Cursor | Stop condition | Owner |
| --- | --- | --- | --- | --- |
| cloudflare | api/capabilities/storage/cloudflare-r2.adapter.ts | result_info.cursor | No cursor returned | API/data |
| cloudflare | api/capabilities/database/cloudflare-d1.adapter.ts; api/capabilities/cache/cloudflare-kv.adapter.ts; api/capabilities/queue/cloudflare-queues.adapter.ts; api/capabilities/network/cloudflare-zones.adapter.ts; api/capabilities/ai/cloudflare-workers-ai.adapter.ts | page + per_page | total_count / total_pages reached or a short page | API/data |
| oracle-cloud | every OCI adapter (network, database, storage, compute, monitoring) | opc-next-page response header, sent back as page | Header absent or a repeated page token | API/data |
| oracle-cloud | api/capabilities/storage/oracle-cloud-buckets.adapter.ts | page + limit (1000 for buckets, 100 for volumes) | Header absent | API/data |
| vercel | api/capabilities/compute/vercel-deployments.adapter.ts | until (limit=100) | Last page or an already-seen cursor | API/data |
| neon | api/capabilities/database/neon.adapter.ts | pagination.cursor (limit=400) | No cursor or a repeated cursor | API/data |
| mongodb-atlas | api/capabilities/database/mongodb-atlas.adapter.ts | pageNum + itemsPerPage=500 | Short page | API/data |
| sentry | api/capabilities/monitoring/sentry.adapter.ts | Link rel=next (per_page=100) | No next link | API/data |
| github | api/capabilities/compute/github-actions.adapter.ts | page + per_page=100 | total_count reached or a short page | API/data |
| aws | api/capabilities/cloud-inventory/aws.adapter.ts | NextToken | No token or a repeated token | API/data |
| google-cloud | api/capabilities/cloud-inventory/google.adapter.ts | pageToken (pageSize=500) | No token or a repeated token | API/data |
| azure | api/capabilities/cloud-inventory/azure.adapter.ts | nextLink | No link, a visited URL, or an off-origin/off-path link (error) | API/data |
| cloudflare | api/credentials/cloudflare-connection.ts | page + per_page=50 (account discovery) | total_pages reached, a short page, or a repeated account page | API/data |
| cloudflare | api/access-keys/r2-access.ts | page + per_page=50 (token recovery) | total_pages reached or a short page; bounded at 20 pages | API/data |
| oracle-cloud | api/settings/oracle-cloud-discovery.ts | opc-next-page (compartment and region discovery) | Header absent, a repeated page, or 100 pages | API/data |
| firecrawl, context7, supabase, turso, upstash, resend, grafana-cloud | their adapters | none | One request per resource | API/data |

Not a cursor but the same class of risk: the Cloudflare Zone list unions partially scoped answers and keeps the highest-ranked duplicate, and the Azure continuation is rejected unless it stays on the subscription resource list at management.azure.com.

## Redirects and rewrites

| Surface | Behaviour | Evidence | Owner |
| --- | --- | --- | --- |
| Direct fetch calls that refuse redirects | redirect: error is set on some calls only: Cloudflare R2 storage and R2 access, Supabase storage provisioning, Google Cloud and Azure inventory, Context7 documentation search, Resend domain inventory, hosted state, Cloudflare account discovery, OCI scope discovery, the quota usage collector, Drift forum, the proxy status read and MCP remote OAuth. | api/capabilities/storage/cloudflare-r2.adapter.ts; api/capabilities/storage/supabase-buckets.adapter.ts; api/capabilities/cloud-inventory/google.adapter.ts; api/capabilities/cloud-inventory/azure.adapter.ts; api/capabilities/ai/context7-ai.adapter.ts; api/notifications/resend.adapter.ts; api/hosted-state.ts; api/access-keys/r2-access.ts; api/credentials/cloudflare-connection.ts; api/settings/oracle-cloud-discovery.ts; api/quotas/collectors/provider-usage.ts; api/quotas/drift-forum.ts; api/operations/operations.controller.ts; mcp/remote/access-identity.ts | API/data |
| Direct fetch calls that follow redirects | The remaining adapter fetches do not set redirect: error themselves (fetch defaults to follow): Cloudflare KV, Queues, Workers, Workers AI, D1 and Zones; every OCI capability adapter; Vercel, Firecrawl, Neon, Supabase database and edge functions, Turso, Upstash, GitHub, Grafana Cloud, MongoDB Atlas and Sentry; the Cloudflare email and OCI ONS notification adapters (through the Nest HttpClient); the Upstash collector; the credentials vault. AWS goes through the SDK HTTP client, and the proxy relay forwards bytes without following anything. | api/capabilities/cache/cloudflare-kv.adapter.ts; api/capabilities/database/cloudflare-d1.adapter.ts; api/capabilities/network/oracle-cloud-vcn.adapter.ts; api/capabilities/compute/vercel-deployments.adapter.ts; api/capabilities/search/firecrawl-search.adapter.ts; api/quotas/collectors/upstash.collector.ts; api/settings/credentials-vault.ts; proxy/proxy.ts | API/data |
| MCP OAuth callback | redirect_uri is PUBLIC_URL + /callback, used for both the Cloudflare Access authorization request and the token exchange. | mcp/remote/access-identity.ts | API/data |
| MCP authorize | 302 to Cloudflare Access sign-in; after consent a 302 back to the client redirectTo, with an error redirect when authorization fails. | mcp/remote/worker.ts | API/data |
| Dashboard legacy routes | /providers, /services, /connections/providers/detail, /api-keys and /flows forward their query to the new Connections or Access Keys pages; /quotas and /analytics forward under Analytics. | ui/features/connections/legacy-redirect.tsx; ui/features/access-keys/legacy-redirect.tsx; ui/features/analytics/redirects.tsx | Frontend |
| Vercel deployment rewrite | /api/:path* is rewritten to /api/control?__control_route=:path (not a redirect); /api responses are private, no-store. | deploy/vercel.json | Platform |

## Auth headers and credential fields

Fields come from api/credentials/stored-adapters.provider.ts; the scheme comes from each adapter.

| Provider | Credential fields | Scheme sent upstream | Owner |
| --- | --- | --- | --- |
| cloudflare | cloudflareApiToken; cloudflareAccountId (network: account optional; storage/notifications: optional extras) | Authorization: Bearer <token> (Cloudflare API) | API/data |
| oracle-cloud | oracleOcid, oracleUserOcid, oracleFingerprint, oraclePrivateKey, oracleRegion; optional oracleCompartmentId; notifications adds oracleOnsTopicId; storage adds vault fields | OCI HTTP Signature (keyId tenancy/user/fingerprint, signed headers) | API/data |
| vercel | vercelToken | Authorization: Bearer <token> | API/data |
| firecrawl | firecrawlApiKey | Authorization: Bearer <key> | API/data |
| context7 | context7ApiKey | Authorization: Bearer <key> | API/data |
| neon | neonApiKey | Authorization: Bearer <key> | API/data |
| supabase | supabaseAccessToken, supabaseProjectRef; optional supabaseStorageServiceKey | Authorization: Bearer <access token>; storage data plane uses the service key when set | API/data |
| turso | tursoApiToken | Authorization: Bearer <token> | API/data |
| upstash | upstashEmail, upstashApiKey | Management API: Basic <base64(email:api key)>; Redis REST data plane: Bearer <api key> | API/data |
| resend | resendApiKey; optional resendFrom, resendTo, resendSubject | Authorization: Bearer <key> | API/data |
| aws | awsAccessKeyId, awsSecretAccessKey, awsRegion; optional awsSessionToken | AWS SigV4 (SDK) | API/data |
| google-cloud | googleCloudProjectId, googleCloudServiceAccountKey | OAuth2 Bearer from a signed JWT-bearer grant | API/data |
| azure | azureTenantId, azureClientId, azureClientSecret, azureSubscriptionId | OAuth2 Bearer from the tenant client-credentials token | API/data |
| github | githubToken | Authorization: Bearer <token>; accept: application/vnd.github+json; x-github-api-version pinned | API/data |
| grafana-cloud | grafanaCloudApiToken, grafanaCloudStackId | Authorization: Bearer <token> | API/data |
| mongodb-atlas | mongodbAtlasPublicKey, mongodbAtlasPrivateKey | HTTP Digest (challenge answered) | API/data |
| sentry | sentryAuthToken | Authorization: Bearer <token> | API/data |
| MCP remote | OAuth grant (control:mcp scope) from Cloudflare Access identity | Authorization: Bearer <MCP OAuth token>; identity via Cloudflare Access | API/data |
| Hosted state | state secret | Authorization: Bearer <secret> | API/data |
| Proxy status | PROXY_STATUS_TOKEN (optional) | x-proxy-status-token header or token query parameter | Platform |

Environment variables can supply any field (CONTROL_CREDENTIALS_FILE resolves a file first; the environment variable named after the field is the fallback, e.g. CLOUDFLARE_API_TOKEN, NEON_API_KEY). The environment fallback applies only to the default account.

## Default accounts

- Every Provider has one implicit account named default (DEFAULT_ACCOUNT in api/credentials/credentials.ts). Named accounts are extra credential sets stored under the same Provider; default is always listed first.
- The Credentials file holds per-Provider, per-account fields; CONTROL_CREDENTIALS_FILE selects it, otherwise the data directory or the system location is used. The environment fallback applies only to the default account.
- accountCredentialFields groups the fields that form one reusable identity and scope per account: oracle-cloud (tenancy, user, fingerprint, key, region), vercel (token), firecrawl (key), supabase (access token, project ref), upstash (email, key), aws (access key, secret, region, session token), google-cloud (project, service-account key), azure (tenant, client, secret, subscription).
- The MCP account input and every HTTP account parameter are optional; omitting them means the default account. Account names are at most 64 characters and may not be __meta or __proto__.
- Wave 7 maps the legacy default account into the new Workspace; ambiguous legacy scopes go to the review queue. No account is renamed at this baseline.
- Owner: API/data.

## Proxy topology

| Component | Value | Evidence | Owner |
| --- | --- | --- | --- |
| Client entry | TCP relay on PROXY_PORT 3307 (PROXY_HOST 127.0.0.1 by default) | proxy/config.ts | Platform |
| Upstream | MYSQL_TARGET 127.0.0.1:3306 (host:port; a bare host keeps 3306) | proxy/config.ts | Platform |
| Status endpoint | HTTP JSON on PROXY_METRICS_PORT 3308, PROXY_METRICS_HOST 127.0.0.1; PROXY_STATUS_TOKEN optional (query token or x-proxy-status-token) | proxy/status.ts; proxy/metrics.ts | Platform |
| Control API view | GET /proxy/status reads PROXY_STATUS_URL (default http://127.0.0.1:3308/proxy/status) and re-exposes it | api/proxy/proxy-status.ts; api/proxy/proxy.controller.ts | API/data |
| Dashboard | MySQL proxy card renders the API status | ui/features/proxy/proxy-status-card.tsx | Frontend |
| Deployment | Separate long-lived VM process (xiroserver today, Oracle A1 later), systemd control-proxy.service; never on Vercel | control/proxy/README.md; deploy/vercel.json | Platform |
| Security | The relay forwards bytes untouched and handles no credentials; bind loopback or reach it over SSH/Tailscale | control/proxy/README.md; proxy/proxy.ts | Platform |
| Tests | Unit tests plus a Docker MySQL integration test (skipped without Docker) | proxy-test/proxy.test.ts; proxy-test/mysql.integration.test.ts | Platform |

## Cron and schedule

| Job | Schedule | Entry point | Guard | Owner |
| --- | --- | --- | --- | --- |
| Hosted quota sample | 0 0 * * * (daily) | deploy/vercel.json -> /api/sample-quotas -> api/operations/operations.controller.ts | CRON_SECRET bearer | Platform (deploy), API/data (job) |
| Hosted credential check | 0 20 * * * (daily) | deploy/vercel.json -> /api/sample-credentials -> api/operations/operations.controller.ts | CRON_SECRET bearer | Platform (deploy), API/data (job) |
| Local quota sampler | every 10 minutes (SAMPLE_INTERVAL_MS = 600000) plus a daily 20:00 UTC access check | api/operations/quota-sampler.ts (setInterval/setTimeout, unref) | None; runs only when not hosted | API/data |
| Collector refresh | On demand from the sampler or the quotas endpoint | api/quotas/collectors/collector-registry.ts | Provider-specific allowance verification | API/data |

Exactly one scheduler writes in production. Wave 9 keeps the new scheduler unowned until cutover, then hands ownership over and confirms a single writer.

## Review queue

105 matrix rows need a decision before they can leave the queue. Grouped by reason:

| Reason | Rows | Count | Needed decision |
| --- | --- | --- | --- |
| Provision half is implemented; the key-issuance half has no baseline handler. | cloudflare/d1/provision-database-and-key<br>cloudflare/workers-kv/provision-namespace-and-key<br>cloudflare/queues/provision-queue-and-key<br>oracle-cloud/nosql/provision-table-and-key<br>oracle-cloud/object-storage/provision-bucket-and-key<br>supabase/storage/provision-bucket-and-key | 6 | Implement key issuance for the path or keep it disabled in policy. |
| Provision and native R2 key issuance are implemented; the new-bucket path is disabled in policy pending measured R2 allowance. | cloudflare/r2/provision-bucket-and-key | 1 | Enable when measured R2 allowance exists, or keep the path disabled. |
| No baseline handler at c73fb631; the target catalog lists this operation but no adapter, act or provision code serves it. | cloudflare/d1/query<br>cloudflare/d1/execute<br>cloudflare/d1/verify-database<br>cloudflare/d1/issue-key<br>cloudflare/workers-kv/verify-namespace<br>cloudflare/workers-kv/issue-key<br>cloudflare/queues/publish-message<br>cloudflare/queues/verify-queue<br>cloudflare/queues/issue-key<br>cloudflare/workers/invoke-worker<br>cloudflare/dns-cdn/change-dns-record<br>cloudflare/workers-logs/read-worker-logs<br>... | 98 | Implement in the owning Wave, or retire the catalog entry. |

### Provision half is implemented; the key-issuance half has no baseline handler.

- cloudflare/d1: provision-database-and-key (new-database)
- cloudflare/workers-kv: provision-namespace-and-key (new-namespace)
- cloudflare/queues: provision-queue-and-key (new-queue)
- oracle-cloud/nosql: provision-table-and-key (new-table)
- oracle-cloud/object-storage: provision-bucket-and-key (new-bucket)
- supabase/storage: provision-bucket-and-key (new-bucket)

### Provision and native R2 key issuance are implemented; the new-bucket path is disabled in policy pending measured R2 allowance.

- cloudflare/r2: provision-bucket-and-key (new-bucket)

### No baseline handler at c73fb631; the target catalog lists this operation but no adapter, act or provision code serves it.

- cloudflare/d1: query, execute, verify-database (existing-database), issue-key (existing-database)
- cloudflare/workers-kv: verify-namespace (existing-namespace), issue-key (existing-namespace)
- cloudflare/queues: publish-message, verify-queue (existing-queue), issue-key (existing-queue)
- cloudflare/workers: invoke-worker
- cloudflare/dns-cdn: change-dns-record
- cloudflare/workers-logs: read-worker-logs
- cloudflare/vectorize: query-index, upsert-vector, delete-vector
- oracle-cloud/autonomous-database: connect, query, execute
- oracle-cloud/mysql: connect, query, execute
- oracle-cloud/nosql: read-row, write-row, delete-row, verify-table (existing-table), issue-key (existing-table)
- oracle-cloud/object-storage: read-object, write-object, delete-object, verify-bucket (existing-bucket), issue-key (existing-bucket)
- vercel/deployments: trigger-approved-deployment
- vercel/notifications: read-notification-configuration
- vercel/observability: read-observations
- firecrawl/agent: extract-web-data
- neon/postgres: connect, query, execute
- supabase/postgres: connect, query, execute
- supabase/storage: read-object, write-object, delete-object, verify-bucket (existing-bucket), issue-key (existing-bucket)
- supabase/edge-functions: invoke-function
- turso/database: query, execute
- upstash/qstash: publish-message
- upstash/vector: query-index, upsert-vector, delete-vector
- aws/lambda: invoke-function
- aws/s3: read-object, write-object, delete-object
- aws/rds: connect, query, execute
- aws/dynamodb: read-item, write-item, delete-item
- google-cloud/cloud-run: invoke-service, run-job
- google-cloud/cloud-functions: invoke-function
- google-cloud/cloud-storage: read-object, write-object, delete-object
- google-cloud/cloud-sql: connect, query, execute
- google-cloud/firestore: read-document, write-document, delete-document
- google-cloud/spanner: query, execute
- google-cloud/pubsub: publish-message, read-message
- google-cloud/cloud-tasks: enqueue-task
- google-cloud/vertex-ai: infer
- google-cloud/cloud-monitoring: read-metrics
- google-cloud/cloud-logging: read-logs
- azure/app-service: invoke-app
- azure/functions: invoke-function
- azure/container-apps: invoke-app
- azure/openai: infer
- github/actions: read-run, dispatch-approved-workflow
- grafana-cloud/stacks: read-metrics, read-logs, read-traces
- mongodb-atlas/database: connect, query, execute
- sentry/projects: read-issues, read-events, ingest-event

Rows without a queue reason all have a disposition, an owner and a test.

## Open questions

- Which target-only operations belong to Wave 3 (Cloudflare), Wave 4 (OCI, Upstash, Firecrawl, Context7, Resend) or Wave 5 (the other 11 Providers)? This matrix records them all as one queue; the wave split is not decided here.
- Vercel notifications and observability have no baseline adapter. Implement them, or retire those catalog services?
- Grafana Cloud, Sentry and MongoDB Atlas read operations beyond inventory are target-only. Are they in beta scope?
- The balanced Resend and AI inference Flows stay disabled until independent verified quota pools and a scoped inference handler exist (ADR 0016). Who owns enabling them?
- The proxy runs on a VM with MySQL reachable over a private network or tunnel. Which host and network path does Ostia own at cutover (Platform)?
- Eight drift paths from Wave 0.1 are Oracle Cloud surfaces; their target placement is still open.
- Default-account migration for legacy keys depends on Wave 7 mapping. Which legacy scopes are ambiguous enough to need a human decision?
- CONTROL_CLOUDFLARE_ONLY_QA narrows QA to Cloudflare. Does the Ostia test environment keep that switch?

## Reproduce

Baseline SHA:

    git -C /home/xiro/workspace/hub rev-parse HEAD

Manifest paths (expect 659):

    sed -n "/## Manifest/,$p" docs/migration/wave0/01-baseline-manifest.md | grep -c -e "^| control/"

Target catalog services (expect 63):

    grep -c "capability:" /home/xiro/workspace/hub/control/docs/access-flows/catalog.yaml

Provider count (expect 17):

    grep -c -e "name: '" /home/xiro/workspace/hub/control/api/src/providers/provider-catalog.ts
