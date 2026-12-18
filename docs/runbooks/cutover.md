# Hub to Ostia cutover runbook (one beta tester)

> Ticket: [#78](https://github.com/The-Resonance-Team/ostia/issues/78) (Wave 9.1).
> Parent: [#18](https://github.com/The-Resonance-Team/ostia/issues/18).
> Sibling tickets: [#79](https://github.com/The-Resonance-Team/ostia/issues/79)
> (pre-flight and smoke scripts) and
> [#80](https://github.com/The-Resonance-Team/ostia/issues/80) (post-cutover
> verification, revocation and handoff report).
> Owners: Product/maintainer + Platform/release.
> Ledger: [key-ledger-template.md](../migration/wave9/key-ledger-template.md).

This runbook performs the breaking cutover from Hub Control to Ostia for one
beta tester with one Personal Workspace. It is "breaking" because no usable Hub
key is reused: every gateway key, MCP authorization and native Provider token
is reissued (in Ostia, or at the Provider for native tokens) and the old one is
revoked afterwards. There is no
maintenance window and no global write freeze: the tester simply avoids
side-effect operations in Hub while the clients are switched
([source plan](https://github.com/The-Resonance-Team/ostia/issues/18)).

The single-writer rule holds for the whole runbook: at most one scheduler
dispatches work, either Hub's collector or Ostia's scheduler, never both. The
order is always: stop the old writer, confirm it stopped, start the new one.

## How to read this runbook

| Marker                   | Meaning                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| **PENDING (staging)**    | Needs the real staging or production environment (domain, identity provider, TLS, managed PostgreSQL). Never faked. |
| **PENDING (maintainer)** | Needs the maintainer's real credential or secret-store access. Never pasted into a command, file or ticket.         |
| **PENDING (script)**     | The automation does not exist yet (for example the automated delta check).                                          |
| **PENDING (product)**    | The mechanism does not exist in the product yet (for example the scheduler writer lock).                            |
| `[OPERATOR]`             | Filled in at cutover time in the private cutover record; never committed with real values.                          |

Commands in this runbook use placeholder variables (`$OSTIA_API_URL`,
`$DATABASE_URL`, `$WORKSPACE_HOST`). Values come from the deployment secret
store and the GitHub environment, never from the repository.

## Roles

One person may hold several roles; the decision table names the role that
decides.

| Role          | Owns                                                                   | Decides                                    |
| ------------- | ---------------------------------------------------------------------- | ------------------------------------------ |
| Cutover lead  | Platform/release. Executes the steps, keeps the record and the ledger. | Technical rollback through write point W3. |
| Product owner | Product/maintainer. Go/no-go, tester communication, product rollback.  | Rollback or forward-fix from W4 onward.    |
| Data owner    | API/data. Import, reconciliation, key transfer, grants.                | Whether state is reconcilable.             |
| Tester        | The beta user. Uses the subdomain and the clients.                     | Sign-off of the subdomain and the clients. |
| Maintainer    | Real credentials, secret stores and Provider accounts.                 | Supplies the PENDING (maintainer) inputs.  |
| On-call       | `platform-oncall` and `release-owner` alert routes.                    | Incident handling during the window.       |

## Cutover record (fill before step 1)

The record is completed at cutover in a private operational note or a
redacted PR comment. Keep real hostnames, names and contact details out of this
public repository.

| Field                                                                    | Value                                                                  |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Cutover window (UTC)                                                     | `[OPERATOR]`                                                           |
| Release SHA                                                              | `[OPERATOR]` from the release manifest                                 |
| Release manifest digest                                                  | `[OPERATOR]`                                                           |
| Snapshot ID, snapshot checksum, manifest totals checksum                 | `[OPERATOR]` (after step 2 export)                                     |
| Hub collector last run and stopped at / Ostia scheduler started at (UTC) | `[OPERATOR]` (step 2 and step 3)                                       |
| Ledger location                                                          | link to the completed key ledger                                       |
| Workspace host                                                           | `<workspace-slug>.<base domain>`                                       |
| Operations contacts                                                      | `[OPERATOR]`: cutover lead, product owner, data owner, tester, on-call |
| Go/no-go                                                                 | [ ] Product owner [ ] Cutover lead                                     |
| Rollback owners (W0-W7)                                                  | [ ] Cutover lead [ ] Data owner [ ] Product owner                      |

## Write points

The [rollback decision table](#rollback-decision-table) refers to these
points. A write point is a state, not a step number; several can be true at
once, and the highest-numbered one that applies governs the decision.

| ID  | Name                   | What becomes true                                                | Reversible by                     |
| --- | ---------------------- | ---------------------------------------------------------------- | --------------------------------- |
| W0  | Pre-cutover            | Nothing in Ostia is used by a client. Hub is authoritative.      | Abort; no action.                 |
| W1  | Target imported        | Ostia has a copy of the state; Hub still serves every client.    | Discarding or keeping the target. |
| W2  | New key issued         | An Ostia gateway key or MCP grant exists; no client uses it yet. | Revoking the new key.             |
| W3  | Client switched        | Clients point at Ostia; only read-only smoke has run.            | Pointing clients back at Hub.     |
| W4  | First target write     | A Run or upstream effect happened through Ostia.                 | Reconcile first, then choose.     |
| W5  | Native key replaced    | A Provider-native token was reissued at the issuer.              | Forward-fix only.                 |
| W6  | Scheduler handed over  | Ostia is the only dispatcher; the Hub collector is stopped.      | Stop Ostia, then re-enable Hub.   |
| W7  | Old credential revoked | A Hub or Provider credential is dead.                            | Reissue, never restore.           |

## Preconditions

- The Wave 7 rehearsal was reviewed: [rehearsal report](../migration/wave7/rehearsal-report.md).
- The staging rehearsal passed, or its unmeasured items are accepted by the
  product owner: **PENDING (staging)**, see
  [Wave 7.3 staging rehearsal](../migration/wave7/03-rehearsal.md#staging-rehearsal-pending).
- The candidate SHA passed staging and its evidence is fresh
  ([staging runbook](./staging.md)).
- Secret-store access for the window: Hub state key, Hub Credentials master
  key, the snapshot export key (`OSTIA_EXPORT_KEY`) and the Ostia KMS keyring
  with its active key: **PENDING (maintainer)**.
- Hub access for the window: the host and database login that disables the
  collector cron entries and reads `collector_runs`, and the Hub admin
  credential that revokes the old gateway keys and MCP authorizations:
  **PENDING (maintainer)**.
- A fresh restore drill proves the target database can be restored with a
  recorded RTO (the Wave 7 local drill is measured; managed PITR is
  **PENDING (staging)**). The final snapshot gets its own drill in step 2.
- The ledger is copied from the template and every known item is inventoried.
- The tester is available, knows the window, and will avoid Hub
  side-effect operations until the client switch is done.
- A private channel to the tester and to on-call is open.
- The operator has `gh` (authenticated to the repository), `bun`, `psql`,
  `mysql` and `curl`.

## Pre-flight (before step 1)

[preflight.mjs](../../scripts/cutover/preflight.mjs) runs the four checks that
must hold before the cutover starts and prints one line per check plus a
verdict:

| Check              | What it proves                                                                                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backup-snapshot`  | A fresh logical snapshot exists and `pg_restore --list` reads it. The database URL reaches pg_dump through the libpq environment, never the command line, and an existing snapshot is never overwritten.                                                                                                            |
| `counts-checksum`  | Every table is fingerprinted (count plus a sorted row-text checksum) inside each Workspace's tenant context. `--baseline` reconciles against a recorded fingerprint; `--verify-restore` restores the snapshot into a scratch database and compares again.                                                           |
| `client-readiness` | `/health`, `/ready` and `/version` answer, and with `--workspace-host` plus `--session-cookie` the tester's session resolves the expected Workspace.                                                                                                                                                                |
| `scheduler-writer` | Exactly one session holds the `ostia:collector:writer` advisory lock when `--expect one` (none before the handoff with `--expect none`). With `--expect none` the probe proves the lock is free by acquiring and releasing it; with `--expect one` a second acquire is refused. The probe always releases its lock. |

```sh
bun scripts/cutover/preflight.mjs \
  --database-url "$DATABASE_URL" \
  --snapshot-dir .scratch/cutover-preflight \
  --workspace-slug <workspace-slug> \
  --baseline .scratch/cutover-preflight/fingerprint.json \
  --base-url "$OSTIA_API_URL" --workspace-host "$WORKSPACE_HOST" --session-cookie "$COOKIE" \
  --expect none
```

The first run records the fingerprint (name it with
`--record-baseline <path>`); later runs pass it back as `--baseline`.
`--expect one` is the after-handover form used in step 3.7. `--strict` turns
a PENDING into a failure, and `--json` prints machine-readable evidence.

Locally, all four checks run against the rehearsal substrate (PostgreSQL 17 at
`127.0.0.1:5433` and the API with the fixture identity provider). The staging
bring-up, managed PITR restore, real keys and the scheduler lock in the product
stay PENDING, as in the [PENDING summary](#pending-summary).

## Step 1 - Boot production and the Personal Workspace; scheduler unowned

Goal: the Ostia production app serves the tester's subdomain, and nothing in
Ostia owns background work yet.

1. Complete the [cutover record](#cutover-record-fill-before-step-1): schedule,
   SHA, manifest digest, snapshot plan, ledger link, contacts.
2. Deploy the candidate to production with its staging evidence (manual
   dispatch, approval environment):
   ```sh
   gh workflow run deploy.yml --repo The-Resonance-Team/ostia \
     -f environment=production -f release-sha=<candidate-sha> \
     -f staging-run-id=<successful-staging-deploy-run>
   ```
   The production environment values (database, KMS, OAuth client, image
   repository) are maintainer-owned: **PENDING (maintainer)**.
3. Verify the deploy:
   ```sh
   bun scripts/deploy/smoke.mjs --base-url "$OSTIA_API_URL" --sha <candidate-sha>
   ```
   Expected: `/health` ok, `/ready` 200 with PostgreSQL, proxy and telemetry
   checks, and `/version` reporting the candidate SHA.
4. Bring up the Personal Workspace subdomain (DNS wildcard, TLS, identity
   provider) or confirm it is already up: **PENDING (staging)**, follow
   [subdomain onboarding](../onboarding/subdomain.md).
5. Sign in as the tester on `https://<workspace host>/` in a browser and
   confirm the Workspace resolves. `$COOKIE` is the host-only session cookie
   from that browser session (devtools, the `Cookie` request header); it is
   never written to the repository:
   ```sh
   curl -sS "https://$WORKSPACE_HOST/workspace/current" -b "$COOKIE"
   ```
6. Keep the scheduler unowned: do not start the Ostia scheduler. Confirm the
   Hub collector is still the only writer: the two Hub cron entries
   (`/api/sample-quotas`, `/api/sample-credentials`) are enabled and the
   Ostia scheduler has not been started.

### Checkpoint 1

Proceed to step 2 only when all are true:

- [ ] `/version` reports the recorded release SHA; `/health` and `/ready` pass.
- [ ] The tester signs in on the subdomain and sees the correct Workspace.
- [ ] No Ostia scheduler is running; the Hub collector is the only writer.
- [ ] The cutover record is complete enough that another operator could take over.
- [ ] No unexplained alert is firing ([observability](./observability.md)).

If the checkpoint fails, stop: nothing in Hub has changed. This is **W0** in
the decision table.

## Step 2 - Final snapshot, import, reconcile, reconnect

Goal: Ostia holds the tester's state, verified and idempotent, while Hub keeps
serving. Do not put Hub into maintenance mode and do not freeze the whole
system.

1. Tell the tester: no side-effect operations in Hub until the client switch
   is done. Reading is fine.
2. Stop the Hub collector (disable the cron entries for
   `/api/sample-quotas` and `/api/sample-credentials`), record the last
   `collector_runs` timestamps in the cutover record and confirm they stop
   advancing. This starts
   the single-writer handoff; it is not itself a rollback point, but a W1
   rollback re-enables the collector. Background work pauses until the
   scheduler handoff in step 3; user writes are not frozen.
3. Export the final snapshot with the Wave 7.1 exporter exactly as in the
   [staging rehearsal](../migration/wave7/03-rehearsal.md#staging-rehearsal-pending).
   Record the snapshot ID, the manifest totals checksum and the snapshot
   checksum in the cutover record. Store the snapshot in the secret-managed
   bucket, never in the repository.
4. Import into the target Workspace, then import the same snapshot again
   (same commands as the [staging rehearsal](../migration/wave7/03-rehearsal.md#staging-rehearsal-pending)).
   The second run must answer `already-completed` and change no row.
5. Reconcile: fingerprint every table in the target schema (count plus
   row-text checksum, tenant scoped, the method in the
   [rehearsal report](../migration/wave7/rehearsal-report.md#reconciliation))
   after the first import, after the second and after the restore.
   Compare the ledger dispositions with the manifest record count. Zero
   unexplained differences.
6. Review queue and quarantine: export both with their reasons, resolve each
   item or defer it with an owner. Quarantine must be empty or explained.
7. Reconnect the Accounts the import flagged (`credential-unverifiable`,
   `mcp-authorization-needs-consent`, legacy `default` Account reviews), with
   the tester where a consent or sign-in is required. A deferred item keeps an
   owner in the ledger.
8. Key-transfer check: every sealed Credential opens under the target keyring;
   the audit trail records the source and target key versions; every reconnect
   names a digest, never a secret. A source key that becomes unavailable after
   the window degrades to reconnect: safe, but each Account must reconnect.
9. Restore drill: restore the snapshot into a fresh instance (or the managed
   PITR point matching the snapshot), verify the same fingerprints and record
   the RTO:
   **PENDING (staging)** for managed PITR, local drill already measured. The
   local drill is automated by `--verify-restore` in the
   [pre-flight](#pre-flight-before-step-1).
10. Delta: if records were created in Hub after the snapshot, reconcile the
    delta or import a supplementary snapshot per the manifest, and record both
    snapshot IDs. **PENDING (script)** for an automated delta check; until
    it exists, reconcile manually. Owner: Platform/release.

### Checkpoint 2

Proceed to step 3 only when all are true:

- [ ] The second import answered `already-completed` with zero count changes.
- [ ] Zero unexplained reconciliation differences; every discrepancy has an explanation.
- [ ] Quarantine is empty or explained; every review item is resolved or deferred with an owner.
- [ ] Key transfer is verified and the source keys stay available for the window.
- [ ] The snapshot restore is verified with a measured RTO (or PITR evidence).
- [ ] The Hub collector timestamps are frozen and the tester confirms no Hub side effects.
- [ ] Every ledger row touched so far has a status and evidence.

If the checkpoint fails, fix and re-run, or stop. Hub is still authoritative:
this is **W1**, and the target can be kept for investigation or discarded.

## Step 3 - Reissue keys and grants, switch clients, confirm the proxy, hand over the scheduler

Goal: every client uses an Ostia-issued key or grant, the data plane works, and
exactly one scheduler dispatches. The old Hub gateway keys and MCP grants stay
valid but unused until step 5; a native Provider token is revoked in this step
once its issuer and consumer have moved. The cutover lead does the platform
work; the tester updates their own clients and consents where a browser is
needed.

1. For each ledger row of kind gateway key: issue the new Ostia key for the
   mapped Flow and scope, and record the new key id and fingerprint. Issue it
   from the console (API Keys -> Create key) or the Flow issuance endpoint; the
   [access-key migration guide](../migration/access-keys.md) lists the Flow
   examples. The secret is shown once and goes to the client's secret store,
   never to the ledger.
2. Update each script or client with the new endpoint and key, then make one
   read-only request. Verify the Workspace and scope:
   ```sh
   curl -sS "$OSTIA_API_URL/workspace/principal" -H "authorization: Bearer $OSTIA_KEY"
   ```
3. MCP: re-consent each MCP client at the Ostia MCP endpoint and record the new
   grant id. The old authorization is not a grant and is not imported.
4. MySQL client and proxy: confirm the proxy status reports the upstream
   reachable, then connect through the proxy:
   ```sh
   curl -fsS -H "x-proxy-status-token: $PROXY_STATUS_TOKEN" \
     "$PROXY_STATUS_URL/proxy/status?probe=1"
   mysql -h 127.0.0.1 -P 3307 -u <user> -p -e 'SELECT 1'
   ```
   `$PROXY_STATUS_URL` is the proxy status listener (port 3308 by default) and
   `$PROXY_STATUS_TOKEN` is the token the API uses; both come from the secret
   store. `<user>` is the tester's MySQL user and `-p` prompts for its
   password; the proxy forwards both to MySQL and stores neither. From a
   workstation, open the tunnel first, as in
   [the proxy runbook](./proxy.md).
5. Native Provider keys (for example Cloudflare R2): confirm the issuer and the
   consumer have moved (the new token works at the Provider and the consumer
   uses it) before revoking the old one. This needs the real Provider
   credential: **PENDING (maintainer)**. A token that cannot be moved stays
   `blocked` in the ledger with an owner.
6. Tick each client in the ledger as `client-updated` once it uses the new key.
7. Scheduler ownership: start exactly one Ostia scheduler with the writer lock.
   Confirm from a second database session that the lock is held:
   ```sh
   psql "$DATABASE_URL" -c "SELECT pg_try_advisory_lock(hashtext('ostia:collector:writer')) AS acquired;"
   ```
   `acquired` must be false. If it is true, no scheduler holds the lock: the
   one-shot psql session releases the probe when it exits (in an interactive
   session, run `SELECT pg_advisory_unlock(hashtext('ostia:collector:writer'));`
   first) and the handoff is not done. Then start a second
   scheduler once as a contention check: it must exit without writing. The Hub
   collector stays stopped. The same probe is automated:
   `bun scripts/cutover/preflight.mjs --database-url "$DATABASE_URL" --expect one`.
   The lock in the product is **PENDING (product)** because the worker is a
   stub; the Wave 7 rehearsal validated the mechanism only
   ([report](../migration/wave7/rehearsal-report.md)).

### Checkpoint 3

Proceed to step 4 only when all are true:

- [ ] Every ledger row in this phase is `reissued`, `client-updated` or `verified`, with evidence.
- [ ] The old Hub key is still valid but unused (not revoked yet).
- [ ] Proxy status is reachable and the upstream is reachable; the MySQL client works through it.
- [ ] Native keys: issuer and consumer moved before the old token is revoked, or the row is held as `blocked` with an owner.
- [ ] Exactly one scheduler holds the writer lock; the Hub collector is stopped.

If the checkpoint fails, the write point is **W2** (no client uses the new key
yet) or **W3** (clients switched, read-only only), or the highest point reached
if a native token was already revoked (**W5** or **W7**). See the decision table.

## Step 4 - Smoke in order

Run the checks in this order and do not skip ahead. The cutover lead runs the
checks and records the evidence; the tester performs the browser login and the
client consents. Each row records the
evidence: request id, response snippet, screenshot path or audit event id.
Risky upstream operations use a read-only request or the staging fixture; a
check that cannot be done safely is marked PENDING with an owner, never faked.

| #   | Check                  | What passes                                                                  | Evidence                 |
| --- | ---------------------- | ---------------------------------------------------------------------------- | ------------------------ |
| 1   | Login on subdomain     | Sign-in through the apex callback lands on the tenant host with a session.   | Request ids, cookie host |
| 2   | Connect/verify         | One Account connection verifies through a Provider read.                     | Verification result      |
| 3   | Inventory              | The connected Account and its Services appear with quota state.              | Screenshot or JSON       |
| 4   | Quota/analytics        | Quota report and analytics load for the Workspace; no stale or unknown unit. | Report excerpt           |
| 5   | One Flow with evidence | One Flow Run completes and leaves a Run record, audit event and evidence.    | Run id, audit id         |
| 6   | Gateway key            | The new gateway key reaches the expected operation and nothing else.         | Request id               |
| 7   | MCP                    | The MCP client lists tools within the granted scopes.                        | Grant id, tool list      |
| 8   | Proxy                  | `SELECT 1` through the proxy and `upstream.reachable=true`.                  | Command output           |
| 9   | Background schedule    | A scheduled job runs under the single writer and its result is recorded.     | Job id, collector state  |

[smoke.mjs](../../scripts/cutover/smoke.mjs) runs the nine checks below in
this order:

```sh
bun scripts/cutover/smoke.mjs \
  --base-url "$OSTIA_API_URL" --tenant-host "$WORKSPACE_HOST" --session-cookie "$COOKIE" \
  --provider <provider> --capability <capability> --account <account> \
  --gateway-key <gateway-key> --operation <operation> --denied-operation <other-operation> \
  --mcp-grant <grant-id> --bridge-token <bridge-token> \
  --proxy-status-url "$PROXY_STATUS_URL" --proxy-status-token "$PROXY_STATUS_TOKEN" \
  --database-url "$DATABASE_URL"
```

A FAIL stops the run and the later checks are SKIPPED (do not skip ahead); a
PENDING names the steps that enable it and is accepted only with an owner. The
risky steps are opt-in or read-only: `--allow-flow-run` is required for the one
Flow Run, the gateway call is a read-only search, and the MCP, proxy and
background checks read state. The gateway check passes only when the key also
refuses another real operation (`--denied-operation`); reaching it is a
failure. `--fixture-auth` performs the login handoff for
real against a local API started with `OSTIA_AUTH_FIXTURE=1`; on staging the
tester signs in and the operator supplies the session cookie. Steps that need a
real credential or staging report PENDING rather than a fake pass.

### Checkpoint 4

Proceed to step 5 only when all are true:

- [ ] All nine checks pass, or are explicitly PENDING with an owner and accepted
      by the product owner; no faked pass.
- [ ] Exactly one Flow Run with evidence; the Run list and audit show no extra upstream effect.
- [ ] No unexplained 5xx spike or alert ([SLO](./slo.md), [observability](./observability.md)).
- [ ] The tester confirms the subdomain works from their browser.

The first write through Ostia is **W4**. A failed smoke after it goes to the
decision table with reconciliation first.

## Step 5 - Sign-off, revoke and close the ledger

Goal: the tester signs off, the old credentials are dead, and the evidence is complete.

1. The tester signs off both the user subdomain and the list of clients in the
   ledger.
2. Rollback assignment: confirm the [decision table](#rollback-decision-table)
   owners are recorded in the cutover record, and record every write point
   reached (and any rollback decision) in the record and the ledger.
3. Revoke the old credentials per ledger: Hub gateway keys, MCP
   authorizations and native Provider tokens. Revoke each at its issuer (Hub
   for Hub keys and authorizations, the Provider for native tokens) and record
   the evidence per row; the
   [access-key migration guide](../migration/access-keys.md) describes the
   per-issuer split. Hub access and Provider credentials are the maintainer
   inputs above. A revoked key is never restored: if it is needed again,
   reissue it through the normal Flow.
4. Keep the Hub collector disabled. Confirm one scheduler writer, Ostia
   collector freshness, job queue and error rate for a stabilization window
   ([observability](./observability.md)).
5. Keep the final snapshot and the restore evidence until
   [#80](https://github.com/The-Resonance-Team/ostia/issues/80) closes and the
   retention window passes.
6. Close every ledger row: `revoked`, `retired` or `not-applicable`; a row
   that cannot close stays `blocked` with an owner and a reason.
7. Hand off to #80 with the completed ledger, the snapshot IDs and the smoke evidence.

### Checkpoint 5 - the cutover gate

- [ ] The tester signed off the subdomain and the clients.
- [ ] Every ledger row has a terminal status and evidence, or an owner for `blocked`.
- [ ] Old credentials are revoked with evidence; nothing can authenticate as Hub.
- [ ] Exactly one scheduler writer (the Ostia collector); the Hub collector
      stays disabled.
- [ ] The restore snapshot is still usable.
- [ ] The handoff report for #80 is started.

## Rollback decision table

The source plan's rule: **before a new write**, rollback means pointing the
client back at Hub and returning scheduler ownership to the old backend;
**after a new write or key**, reconcile Run state, upstream effects and grants
before rolling back. If rollback would create drift that cannot be reconciled,
continue forward-fixing on the target instead.

Always, in this order: stop the Ostia scheduler, confirm the lock is released,
then re-enable the Hub collector. Never run both "for a moment".

| Point | Situation                              | Default decision        | Action                                                                                                                                                                                             | Reconcile first                                    | Reconciles   | Decides       | Informs               |
| ----- | -------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------ | ------------- | --------------------- |
| W0    | Before step 2                          | Abort                   | Stop. No Hub change.                                                                                                                                                                               | Nothing                                            | -            | Cutover lead  | Product owner         |
| W1    | Import done, no key in use             | Rollback                | Keep Hub authoritative. Re-enable the Hub collector, stop importing; keep or discard the target for investigation.                                                                                 | Nothing                                            | -            | Cutover lead  | Data owner            |
| W2    | New key or grant issued, unused        | Rollback                | Revoke the new key/grant. Clients stay on Hub and the Hub collector resumes.                                                                                                                       | Nothing                                            | -            | Cutover lead  | Data owner            |
| W3    | Clients switched, read-only smoke only | Rollback                | Point clients back at Hub with the old key (still valid) and resume the Hub collector. Revoke the new key after confirming no write.                                                               | Confirm no Run or upstream effect used the new key | Cutover lead | Cutover lead  | Product owner, tester |
| W4    | First Ostia write or upstream effect   | Reconcile, then choose  | Stop clients and scheduler. Reconcile Runs, upstream effects, grants and quota against both sides. If consistent: roll back clients and re-enable the Hub collector. If not: forward-fix on Ostia. | Yes: Runs, upstream effects, grants, quota         | Data owner   | Product owner | Tester                |
| W5    | Native Provider token replaced         | Forward-fix             | The old token cannot be un-revoked. Reissue through the Provider or continue on the new token; never restore the old one.                                                                          | Provider token state, consumer                     | Data owner   | Product owner | Tester                |
| W6    | Scheduler handed over                  | Rollback or forward-fix | Stop Ostia first, confirm the lock is free, then re-enable Hub; confirm Hub timestamps advance and exactly one writer. If Hub cannot resume, stay on Ostia.                                        | Collector timestamps, advisory-lock probe          | Cutover lead | Product owner | Data owner, tester    |
| W7    | Old Hub or Provider credential revoked | Forward-fix             | The old credential is gone. Continue on Ostia; if Hub is truly needed, reissue a new Hub credential through its normal path.                                                                       | Already done                                       | -            | Product owner | Tester                |

Rollback triggers (any of): a failed smoke that blocks the next step, wrong
Workspace or scope, 5xx or readiness alert sustained, double scheduler writer,
quota or Run mismatch that cannot be explained, upstream effect that cannot be
reconciled, or the tester losing access.

Every rollback is recorded in the cutover record and the ledger with time,
point, reason and owner. A double-writer observation is an incident, not a
rollback detail: reconcile both writers' effects before deciding.

## After the cutover

- Monitor the admin path, Collector freshness, job queue, backup age and proxy
  status for the stabilization window; owners are `platform-oncall` and
  `release-owner`.
- #80 verifies, revokes what is left, and writes the handoff report
  (`docs/migration/wave9/cutover-report.md`, from
  [the template](../migration/wave9/cutover-report-template.md)) with the
  tester's sign-off. Re-run the writer and collector probes and build the
  skeleton from the completed ledger with
  `bun scripts/cutover/post-cutover.mjs --ledger <ledger> --database-url "$DATABASE_URL" --report-out <report>`.
- The final snapshot stays restorable for the retention window before it is
  deleted from the secret-managed bucket.

## PENDING summary

| Item                                                        | Why                                                                                                                                                        | Owner            | Unblocked by                                         |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------- |
| Staging bring-up: domain, IdP, TLS, managed PostgreSQL PITR | Not provisioned                                                                                                                                            | Platform/release | [staging runbook](./staging.md) activation checklist |
| Real source keys, snapshot export key and Ostia KMS keyring | Secret store                                                                                                                                               | Maintainer       | **PENDING (maintainer)**                             |
| Production environment values and secrets                   | GitHub environment                                                                                                                                         | Maintainer       | Staging runbook setup table                          |
| Scheduler single-writer lock in the product                 | Worker is a stub                                                                                                                                           | Platform/worker  | Wave 7 report PENDING item 4                         |
| Pre-flight and smoke on real staging                        | Scripts landed in [#79](https://github.com/The-Resonance-Team/ostia/issues/79); staging, real credentials and the product scheduler lock are still PENDING | Platform/release | Staging runbook activation checklist                 |
| Native Provider revocation credentials                      | Real Provider account                                                                                                                                      | Maintainer       | **PENDING (maintainer)**                             |
| Hub host/DB access and admin credential for revocation      | Disable collector, revoke old keys                                                                                                                         | Maintainer       | **PENDING (maintainer)**                             |
| Automated delta check                                       | No script yet                                                                                                                                              | Platform/release | No ticket yet; manual reconciliation in step 2.10    |
| Managed PITR restore drill                                  | Paid managed instance                                                                                                                                      | Platform/release | **PENDING (staging)**                                |

## Open questions

- Where the scheduler writer lock lives (worker process or the API sampler)
  and who owns it at the handoff (Wave 7 report).
- Whether deferred `default` Account reviews resolve by reconnect after the
  cutover or stay queued.
- Whether the tester's MySQL client can move to the Ostia proxy without
  dropping its in-flight connections.
