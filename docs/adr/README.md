# Architecture decision records

Ostia keeps repo-level ADRs here, one numbered file per decision. A context can
keep its own decisions under `<context>/docs/adr/` (see
[`docs/agents/domain.md`](../agents/domain.md)).

## Migrated from Hub

ADRs 0007-0018 were copied from Hub's `docs/adr/` at Hub commit
`c73fb6313f0037290c0f4356d7d383545aa036d6` on 2026-12-16. Their text is
unchanged except for the status note at the top of 0007 and 0008. ADRs 0001-0006
stay in Hub.

| ADR                                                                      | Title                                                                                                              | Status                                                                                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| [0007](./0007-control-center.md)                                         | Run the control center as a Vercel-hosted NestJS API plus Next.js dashboard, with Cloudflare holding durable state | superseded in part: runtime substrate replaced by the hosting/state decision (source plan ADR queue 3); principles kept            |
| [0008](./0008-capability-taxonomy.md)                                    | Model every free-tier platform as a Provider with a capability taxonomy and three adapter depths                   | superseded in part: mandatory adapter depths replaced by provider-first operation support (source plan ADR queue 1); taxonomy kept |
| [0009](./0009-multi-account-credentials.md)                              | Model each Provider signup as an Account under the Provider                                                        | accepted                                                                                                                           |
| [0010](./0010-control-access-keys.md)                                    | Issue direct and gateway access keys through separate trust boundaries                                             | accepted                                                                                                                           |
| [0011](./0011-require-provider-measured-quota.md)                        | Require provider-measured quota for routing                                                                        | accepted                                                                                                                           |
| [0012](./0012-compensate-failed-resource-provisioning.md)                | Compensate failed resource provisioning                                                                            | accepted                                                                                                                           |
| [0013](./0013-version-provider-quota-policies-in-code.md)                | Version provider quota policies in code                                                                            | accepted                                                                                                                           |
| [0014](./0014-scope-unified-keys-to-operations-and-verified-accounts.md) | Scope unified keys to operations and verified accounts                                                             | accepted; its Flow and gateway contracts are superseded by 0015-0016 as noted in its text                                          |
| [0015](./0015-predefine-control-flows-and-delegate-mcp-access.md)        | Predefine Control Flows and delegate cross-service access to MCP                                                   | accepted; 0016 records the target catalog beyond it                                                                                |
| [0016](./0016-define-access-flow-catalog-and-key-boundaries.md)          | Define access Flows in a validated catalog and scope keys to their service                                         | accepted                                                                                                                           |
| [0017](./0017-designate-primary-cloudflare-accounts-per-token.md)        | Designate primary Cloudflare accounts per token                                                                    | accepted                                                                                                                           |
| [0018](./0018-scope-oracle-cloud-connections-to-a-tenancy.md)            | Scope Oracle Cloud connections to a tenancy                                                                        | accepted                                                                                                                           |

## New decisions

Ostia's own decisions continue the numbering at 0019: `NNNN-short-title.md`
with status, context, decision and consequences.

| ADR                                                  | Title                                                                                    | Status             |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------ |
| [0019](./0019-beta-hosting-substrate.md)             | Run the beta bundle as containers on one managed platform                                | superseded by 0023 |
| [0020](./0020-postgresql-durable-state.md)           | Use managed PostgreSQL for durable state with guarded reservations and fenced job leases | accepted           |
| [0021](./0021-beta-region-singapore.md)              | Run the beta in one region: Singapore (ap-southeast-1)                                   | accepted           |
| [0022](./0022-wildcard-hosts-and-tenant-sessions.md) | Serve tenants on wildcard subdomains with host-scoped sessions                           | accepted           |
| [0023](./0023-free-only-hosting.md)                  | Keep hosting free-only and block activation until a compatible runtime is verified       | accepted           |
| [0024](./0024-tag-based-deployment.md)               | Select deployments with release tags, not a deployment toggle                            | accepted           |
