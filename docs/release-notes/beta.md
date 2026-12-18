# Release notes: free beta

Status: **free beta**. This is the first release of Ostia as a managed SaaS:
one Personal Workspace per beta user on its own subdomain, with the Control API,
dashboard, MCP server, worker and TCP proxy running as one bundle.

## What a beta user gets

- **One Personal Workspace** on `<slug>.<base domain>`, with an owner account
  and a host-only session per subdomain.
- **The control center**: connect Provider accounts, inspect inventory, quotas
  and analytics, issue access keys, use MCP access and the MySQL proxy.
- **Free during the beta**: no payment, no card, no plan. Pricing comes after
  the beta, from what the beta measures.
- **No contractual SLA**: the draft SLO is 99.5% admin-path availability per
  month, RPO 24 h and RTO 4 h. See `docs/runbooks/slo.md`.

## How a user joins

The beta is invite-only: there is no open sign-up. A platform admin either

- creates an invite for the user's email (`POST /beta/invites`), which the user
  redeems while onboarding, or
- provisions the Workspace directly when the user's email is in the
  deployment's platform-admin allowlist.

See `docs/runbooks/beta-operations.md`.

## Limits

Abuse limits apply per user and per Workspace for each operation (search,
documentation, credential writes, key issuance, MCP calls, exports and deletion
requests). The current numbers are published by `GET /beta` and listed in
`docs/runbooks/beta-operations.md`. They stop a runaway client or a leaked key;
they are not a usage plan.

## Data

- Export: `POST /workspace/exports` builds a JSON document with the Workspace
  profile, members, Credential **addresses** (never values), access metadata,
  quota history, jobs and audit events. Exports expire after one hour by
  default.
- Deletion: `POST /workspace/deletion` schedules a purge 30 days after the
  request; the owner can export or cancel until then. The purge is a hard
  delete with the Workspace's data cascading with it.
- See `docs/runbooks/data-retention.md` for every retention window.

## What is not in the beta yet

- Subscription, billing and paid plans (Wave 10).
- A second region or multi-region failover (ADR 0021).
- A real identity provider for self-service sign-up; onboarding is assisted.
- Contractual SLA or support hours.

## Migration from Hub Control

Existing Hub users move over the Wave 9 cutover: import, reconcile, reissue
keys and MCP consent, then switch clients. The access-key side is in
`docs/runbooks/access-key-migration.md`; the subdomain side is in
`docs/onboarding/subdomain.md`.
