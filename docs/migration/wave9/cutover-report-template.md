# Wave 9 cutover handoff report (template)

> Ticket: [#80](https://github.com/The-Resonance-Team/ostia/issues/80) (Wave 9.3).
> Parent: [#18](https://github.com/The-Resonance-Team/ostia/issues/18).
> Runbook: [cutover.md](../../runbooks/cutover.md). Ledger: [key-ledger-template.md](./key-ledger-template.md).
> Owners: Product/maintainer + Platform/release.
> Status: **template**. Copy it to `docs/migration/wave9/cutover-report.md` at cutover.

The handoff report closes Wave 9. It records what was verified after the
cutover, which upstream effects were reconciled, which grants were revoked,
what did not match and how it was handled, and the tester's sign-off of the
subdomain and the clients. It is filled on the real cutover environment: the
real smoke, the real key/credential revocation and the tester sign-off are
human actions and stay PENDING with an owner until someone does them.

## How to fill this in

1. Complete the key ledger first (every row has a terminal status and evidence,
   or is `blocked` with an owner and a follow-up ticket).
2. Generate the skeleton from the ledger:
   ```sh
   bun scripts/cutover/post-cutover.mjs \
     --ledger <completed ledger> \
     --database-url "$DATABASE_URL" \
     --workspace-slug <workspace-slug> \
     --report-out docs/migration/wave9/cutover-report.md
   ```
   The script fills the ledger roll-up, the revoked rows and the live
   scheduler/collector probe. Without `--database-url` it reports PENDING and
   makes no single-writer claim.
3. Fill every operator table from the real environment. A value that is not
   available yet stays PENDING with an owner; never invent it.
4. Redact before committing: no real hostname beyond the Workspace slug, no
   person's name, no token, password, connection string or raw Provider
   response. Identifiers, fingerprints, request ids and evidence links only.
5. Every PENDING row must name an owner. A PENDING without an owner is a defect
   in this report.

## Status markers

| Marker      | Meaning                                                                   |
| ----------- | ------------------------------------------------------------------------- |
| **PASS**    | Done on the real environment with evidence.                               |
| **PENDING** | Not done yet; the row names the owner and what unblocks it. Never a pass. |
| **FAIL**    | Attempted and failed; the runbook decision table decides what happens.    |
| **N/A**     | Reviewed and does not apply, with a reason.                               |

## Record

| Field                                                       | Value                                                             |
| ----------------------------------------------------------- | ----------------------------------------------------------------- |
| Cutover window (UTC)                                        | PENDING (cutover lead): from the cutover record                   |
| Release SHA and manifest digest                             | PENDING (cutover lead): from the release manifest                 |
| Snapshot ID, snapshot checksum, manifest totals checksum    | PENDING (cutover lead): from step 2                               |
| Hub collector stopped at / Ostia scheduler started at (UTC) | PENDING (cutover lead)                                            |
| Workspace host                                              | PENDING (cutover lead): redacted `<workspace-slug>.<base domain>` |
| Ledger location                                             | PENDING (cutover lead): link to the completed ledger              |
| Decision-table points reached (W0-W7)                       | PENDING (cutover lead)                                            |
| Operations contacts                                         | PENDING (cutover lead): roles only, no personal details           |

## Verification

### Pre-flight and smoke

Both scripts landed in Wave 9.2 ([#79](https://github.com/The-Resonance-Team/ostia/issues/79)).
Their real run needs the staging bring-up, real credentials and the tester.

| Check                                                    | Result  | Evidence | Owner            |
| -------------------------------------------------------- | ------- | -------- | ---------------- |
| `preflight.mjs` on the real environment (four checks)    | PENDING | -        | Platform/release |
| `smoke.mjs` nine checks in runbook order                 | PENDING | -        | Platform/release |
| One Flow Run with a Run record, audit event and resource | PENDING | -        | Platform/release |
| No unexplained 5xx spike or alert during the window      | PENDING | -        | On-call          |

### Scheduler and collector

The single-writer rule is proven only by a live probe. Fill this from
`post-cutover.mjs` (it reuses the pre-flight advisory-lock probe with
`--expect one`), never from assumption.

| Probe                                                          | Result  | Evidence | Owner            |
| -------------------------------------------------------------- | ------- | -------- | ---------------- |
| `scheduler-writer`: exactly one holder, second acquire refused | PENDING | -        | Platform/release |
| `collector-running`: recent collector run under that writer    | PENDING | -        | Platform/release |

Single-writer statement: PENDING (Platform/release). Write "no duplicate
scheduler or collector" only when both probes passed; otherwise say what the
probe found. A second writer is an incident: reconcile both writers' effects
before deciding anything.

## Runs

One row per Run, oldest first. The smoke Flow Run is the only expected write;
every other Run is explained here. A Run without a Run record, audit event and
resource is a discrepancy.

| Run id  | Flow | Started / finished (UTC) | Outcome | Upstream effects | Reconciled | Evidence | Owner            |
| ------- | ---- | ------------------------ | ------- | ---------------- | ---------- | -------- | ---------------- |
| PENDING | -    | -                        | -       | -                | -          | -        | Platform/release |

## Reconciled upstream effects

Every effect a Run had at a Provider (created, rotated, revoked, written) is
listed with both sides. Reconciled means the expected and observed states
agree, or a runbook decision-table row explains why one side is authoritative.

| Effect  | Provider / account | Expected | Observed | Reconciled | Evidence | Owner    |
| ------- | ------------------ | -------- | -------- | ---------- | -------- | -------- |
| PENDING | -                  | -        | -        | -          | -        | API/data |

Summary: PENDING (API/data) - fill the count of effects reconciled and the
count unresolved. Zero unexplained differences is required for acceptance.

## Revoked grants

From the ledger: every old Hub gateway key, MCP authorization and native
Provider token, with the issuer that confirmed the revocation and the time.
A revoked key is never restored; it is reissued through the normal Flow if it
is needed again.

| Ledger | Item | Issuer | Old ref (never the secret) | Revoked at (UTC) | Issuer confirmed | Evidence |
| ------ | ---- | ------ | -------------------------- | ---------------- | ---------------- | -------- |
| -      | -    | -      | -                          | -                | -                | -        |

PENDING (Maintainer + Platform/release): fill one row per revoked item; the
generator copies the rows the ledger already marks `revoked` or `retired`.

## Discrepancies and how they were handled

Anything that differed between the plan and the real cutover: counts, Runs,
upstream effects, grants, quota, client behavior. Each row names the write
point, the decision and the owner. Unexplained differences block acceptance.

| When    | Point (W0-W7) | Discrepancy | Decision (rollback / forward-fix / accepted) | How it was handled | Owner        | Evidence |
| ------- | ------------- | ----------- | -------------------------------------------- | ------------------ | ------------ | -------- |
| PENDING | -             | -           | -                                            | -                  | Cutover lead | -        |

## Ledger roll-up

Generated by `post-cutover.mjs` from the completed ledger; copy the counts.

| Status           | Count |
| ---------------- | ----- |
| `needed`         |       |
| `reissued`       |       |
| `client-updated` |       |
| `verified`       |       |
| `revoke-pending` |       |
| `revoked`        |       |
| `retired`        |       |
| `blocked`        |       |
| `not-applicable` |       |
| **total**        |       |

Every `blocked` row keeps its owner and a follow-up ticket before this report
is accepted.

## PENDING items and owners

Every open item, with the owner who unblocks it. The three that cannot be done
by the script are listed with their owners even when everything else passes.

| Item                                                 | Why                                             | Owner                         | Unblocked by                                |
| ---------------------------------------------------- | ----------------------------------------------- | ----------------------------- | ------------------------------------------- |
| Real pre-flight and smoke on the cutover environment | Needs staging, real credentials and the tester  | Platform/release              | Staging bring-up and maintainer inputs      |
| Real key/credential revocation at each issuer        | Needs Hub admin access and Provider credentials | Maintainer + Platform/release | Secret-store and Provider access            |
| Tester sign-off of the subdomain and the clients     | Only the tester can accept their own access     | Tester                        | Tester available in the window              |
| Ledger rows still `blocked`                          | Each row's reason                               | The row's owner               | The row's follow-up ticket                  |
| Scheduler/collector live probe, if it did not pass   | No probe or a failed probe                      | Platform/release              | Running scheduler against the real database |

## Tester sign-off

The tester accepts both surfaces. A deferred client keeps a row in the ledger
with an owner.

| Surface                    | Decision                  | Tester handle | Date | Evidence |
| -------------------------- | ------------------------- | ------------- | ---- | -------- |
| Subdomain                  | [ ] accepted [ ] rejected |               |      |          |
| Clients (every ledger row) | [ ] accepted [ ] rejected |               |      |          |

## Handoff checklist

- [ ] Every ledger entry is terminal with evidence, or `blocked` with an owner
      and a follow-up ticket.
- [ ] The live probe shows exactly one scheduler writer and the collector is
      fresh under it; no duplicate collector.
- [ ] The Hub collector stays disabled.
- [ ] All Runs are explained and all upstream effects are reconciled (or the
      remaining ones have an owner and an explanation).
- [ ] Old credentials are revoked with issuer evidence; nothing can
      authenticate as Hub any more.
- [ ] The final snapshot is still restorable for the retention window.
- [ ] The tester signed off the subdomain and the clients.
- [ ] No PENDING item is without an owner.
