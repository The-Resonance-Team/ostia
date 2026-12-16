# Control production readiness

## Accounts and gateway operations

Connections supports one-at-a-time onboarding for the entire provider catalog. Service credential changes commit together for the selected account. Where an adapter supports read-only inventory, the dashboard verifies access after saving and offers a retry. Routing quota is shown independently of the access result.

| Service | Key and routing eligibility |
| --- | --- |
| Email and notifications | Available through operator routing and a scoped MCP grant. Resend has measured daily and monthly quota. Control can verify one credential pool until the upstream API identifies the team that owns the allowance. Cloudflare Email and OCI ONS adapters require verified provider quota before dispatch. [Resend usage](https://resend.com/docs/api-reference/usage/retrieve-usage) |
| Web search | Unified key for `search`. Firecrawl accepts the query contract and reports team credit usage. Independent account pools require a verified team identity. [Firecrawl credit usage](https://docs.firecrawl.dev/api-reference/endpoint/credit-usage) |
| AI chat | Cloudflare Workers AI is exposed as an Act operation. Routing requires current account-scoped usage in Neurons before dispatch. [Workers AI pricing and usage](https://developers.cloudflare.com/workers-ai/platform/pricing/) |
| Context7 documentation search | Unified key for `documentation` at `/gateway/documentation`. Free personal teamspaces have separate quotas when their verified teamspace IDs differ. Keys for the same teamspace share one ledger. [Teamspaces](https://context7.com/docs/api-reference/teamspaces/list-teamspaces) · [Usage](https://context7.com/docs/api-reference/usage/get-api-usage) |
| S3-compatible R2 | Direct access key bound to one Cloudflare account, bucket, jurisdiction and permission. |
| Databases, cache, storage, queues, network, compute and monitoring | Account-scoped inventory and any existing operator actions. Cache actions target an existing namespace or database. These services have no unified key endpoint with interchangeable account targets. |

The provider pin permits same-provider fallback on a definite quota rejection. An explicit account or a destructive request fixes the target. An ambiguous provider result ends a pinned or unified-key request without replaying it elsewhere.

## State and rollout

Deploy the State Worker before the API. Flow instances and new quota history retain stable account identity across renames. Older named quota samples without an account ID stay in the store and are omitted from account views. Configure the remote MCP Worker and Cloudflare Access application before publishing an MCP endpoint. [Remote MCP setup](../mcp/README.md#remote-mcp-with-oauth)

Local tests use emulated provider responses and SQLite-backed Worker bindings. Provider credentials and rollout validation are separate from this test coverage. The TCP proxy's Docker-based MySQL test requires a local Docker engine.
