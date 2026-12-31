# Keep hosting free-only and block activation until a compatible runtime is verified

> **Status:** Accepted (2026-12-31, maintainer chose free-only hosting).
> Supersedes [0019](./0019-beta-hosting-substrate.md). Qualifies the deployment
> and backup assumptions in [0020](./0020-postgresql-durable-state.md) and the
> placement assumptions in [0021](./0021-beta-region-singapore.md).
> [0024](./0024-tag-based-deployment.md) replaces the deployment trigger, not
> this spending restriction.

## Context

The earlier beta plan selected a paid managed container bundle. The maintainer
now restricts hosting providers to Cloudflare and Vercel for any future paid
hosting, and explicitly chose **only free services for this work**. There is
no permission to upgrade either account, enable a trial, confirm a payment or
create a usage-billed resource. A low estimate or an included quota is not
spending approval.

## Decision

Withdraw the Fly.io, Railway and Render hosting recommendation. Evaluate
Cloudflare for ingress and runtime and Vercel for the web surface, but do not
describe that target as deployed or fully compatible. A free database from
another provider may be evaluated; no paid database or trial is authorized.
Keep staging disabled and do not deploy production.

Keep PostgreSQL and its transaction, RLS and job-lock contracts (ADR 0020).
Do not replace it with D1 only to obtain free hosting, and do not use a
container's local disk as durable database storage. A free PostgreSQL service
still needs an authorized account, a verified plan, credentials, limits and a
restore drill. Its backup features must be checked rather than assumed to
meet the production PITR requirement.

The deployment entry points share a checked-in activation block in
`scripts/deploy/hosting-policy.mjs`. The current block is
`CLOUDFLARE_CONTAINERS_PAID_APPROVAL`: the evaluated container runtime requires
a paid plan, which conflicts with this decision. This is a blocker name, not
an environment variable that grants approval. Changing a GitHub variable,
setting a similarly named local variable, adding an adapter or waiting for an
account pause to expire cannot remove the block.

Remove the block only in a reviewed change that implements and verifies a
free-compatible runtime. Any change to the cost restriction needs a separate,
explicit maintainer decision and an updated ADR first. Neither change by
itself proves that staging has deployed.

## Consequences

- Preflight cannot authorize migrations while hosting is blocked. Direct
  deployment applies the same checks before invoking any provider.
- No provider adapter is claimed complete. Offline refusal tests with simulated
  provider CLIs prove the spending boundary, not a successful provider deploy.
- Local API/PostgreSQL smoke and green CI do not constitute hosted staging
  evidence, identity-provider readiness or a working background worker.
- Singapore remains the preferred API/database placement. Recheck actual
  placement, private connectivity and latency on the selected free products;
  the old single-private-network container topology is not provisioned.
- Staging records `deployed=false` and `smoke.ok=false` until a real deployment
  and hosted smoke succeed. The existing production promotion guard stays in
  force.

The dated account observations and remaining compatibility checks live in
[the staging runbook](../runbooks/staging.md#current-activation-blockers).
