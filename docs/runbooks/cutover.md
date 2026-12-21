# Ostia launch runbook (one beta tester)

> Ticket: [#78](https://github.com/The-Resonance-Team/ostia/issues/78) (Wave 9.1).
> Parent: [#18](https://github.com/The-Resonance-Team/ostia/issues/18).
> Sibling tickets: [#79](https://github.com/The-Resonance-Team/ostia/issues/79)
> (pre-flight and smoke scripts) and
> [#80](https://github.com/The-Resonance-Team/ostia/issues/80) (post-launch
> verification and handoff report).
> Owners: Product/maintainer + Platform/release.

This runbook launches Ostia for one beta tester with one Personal Workspace. It
is a **fresh launch**: the Hub held no state and no keys that matter, so there
is nothing to export, import or reconcile, and no old credential to revoke.
Every gateway key, MCP grant and Provider connection is created new in Ostia.
There is no maintenance window and no write freeze. The earlier migration
design is kept as history in [`docs/history/`](../history/).

The single-writer rule holds for the whole runbook: at most one Ostia scheduler
dispatches work. It starts only after the checks in step 3, and a second one
must refuse to run (the `ostia:collector:writer` advisory lock).

## How to read this runbook

| Marker                   | Meaning                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| **PENDING (staging)**    | Needs the real staging or production environment (domain, identity provider, TLS, managed PostgreSQL). Never faked. |
| **PENDING (maintainer)** | Needs the maintainer's real credential or secret-store access. Never pasted into a command, file or ticket.         |
| **PENDING (product)**    | The mechanism does not exist in the product yet (for example a Provider collector the first slice does not cover).  |
| `[OPERATOR]`             | Filled in at launch time in the private launch record; never committed with real values.                            |

Commands use placeholder variables (`$OSTIA_API_URL`, `$DATABASE_URL`,
`$WORKSPACE_HOST`). Values come from the deployment secret store and the GitHub
environment, never from the repository.

## Roles

One person may hold several roles; the decision table names the role that
decides.

| Role          | Owns                                                       | Decides                                    |
| ------------- | ---------------------------------------------------------- | ------------------------------------------ |
| Launch lead   | Platform/release. Executes the steps and keeps the record. | Technical rollback through write point L2. |
| Product owner | Product/maintainer. Go/no-go, tester communication.        | Rollback or forward-fix from L3 onward.    |
| Tester        | The beta user. Uses the subdomain and the clients.         | Sign-off of the subdomain and the clients. |
| Maintainer    | Real credentials, secret stores and Provider accounts.     | Supplies the PENDING (maintainer) inputs.  |
| On-call       | `platform-oncall` and `release-owner` alert routes.        | Incident handling during the window.       |

## Launch record (fill before step 1)

Completed at launch in a private operational note or a redacted PR comment.
Keep real hostnames, names and contact details out of this public repository.

| Field                   | Value                                                     |
| ----------------------- | --------------------------------------------------------- |
| Launch window (UTC)     | `[OPERATOR]`                                              |
| Release SHA             | `[OPERATOR]` from the release manifest                    |
| Release manifest digest | `[OPERATOR]`                                              |
| Ostia scheduler start   | `[OPERATOR]` (step 3)                                     |
| Workspace host          | `<workspace-slug>.<base domain>`                          |
| Operations contacts     | `[OPERATOR]`: launch lead, product owner, tester, on-call |
| Go/no-go                | [ ] Product owner [ ] Launch lead                         |

## Write points

The [rollback decision table](#rollback-decision-table) refers to these points.
A write point is a state, not a step number; several can be true at once, and
the highest-numbered one that applies governs the decision.

| ID  | Name                  | What becomes true                                                | Reversible by                     |
| --- | --------------------- | ---------------------------------------------------------------- | --------------------------------- |
| L0  | Pre-launch            | Nothing in Ostia is used by a client.                            | Abort; no action.                 |
| L1  | New key issued        | An Ostia gateway key or MCP grant exists; no client uses it yet. | Revoking the new key.             |
| L2  | Client switched       | The tester's clients use Ostia; only read-only smoke has run.    | Revoking the key; client reverts. |
| L3  | First Ostia write     | A Run or upstream effect happened through Ostia.                 | Reconcile first, then choose.     |
| L4  | Provider token issued | A Provider-native token was issued at its Provider.              | Revoke at the Provider; reissue.  |
| L5  | Scheduler started     | Ostia's scheduler is the only dispatcher.                        | Stop it; the lock frees itself.   |

## Preconditions

- The candidate SHA passed staging and its evidence is fresh
  ([staging runbook](./staging.md)).
- Secret-store access for the window: the Ostia KMS keyring with its active
  key: **PENDING (maintainer)**.
- A fresh restore drill proves the database can be restored with a recorded RTO
  (managed PITR is **PENDING (staging)**).
- The tester is available and knows the window.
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
`--expect one` is the after-start form used in step 3. `--strict` turns
a PENDING into a failure, and `--json` prints machine-readable evidence.

Locally, all four checks run against a local substrate (PostgreSQL 17 at
`127.0.0.1:5433` and the API with the fixture identity provider). The staging
bring-up, managed PITR restore, real keys and the scheduler lock in the product
stay PENDING, as in the [PENDING summary](#pending-summary).

## Step 1 - Boot production and the Personal Workspace; scheduler unowned

Goal: the Ostia production app serves the tester's subdomain, and nothing in
Ostia owns background work yet.

1. Complete the [launch record](#launch-record-fill-before-step-1): schedule,
   SHA, manifest digest, contacts.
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
6. Keep the scheduler unowned: do not start the Ostia scheduler yet.

### Checkpoint 1

Proceed to step 2 only when all are true:

- [ ] `/version` reports the recorded release SHA; `/health` and `/ready` pass.
- [ ] The tester signs in on the subdomain and sees the correct Workspace.
- [ ] No Ostia scheduler is running.
- [ ] The launch record is complete enough that another operator could take over.
- [ ] No unexplained alert is firing ([observability](./observability.md)).

If the checkpoint fails, stop: no client uses Ostia. This is **L0** in the
decision table.

## Step 2 - Connect Providers, issue keys and grants, switch clients

Goal: the tester's Accounts are connected, every client uses a key or grant
issued by Ostia, and the data plane works. The launch lead does the platform
work; the tester updates their own clients and consents where a browser is
needed.

1. Connect each Provider Account the tester uses (Connections in the console)
   and verify it with a Provider read. The credential is entered by the tester
   or the maintainer, never by the launch lead from a file.
2. For each client that needs a gateway key: issue it for the mapped Flow and
   scope (API Keys -> Create key, or the Flow issuance endpoint; see the
   [access-key guide](../history/access-keys.md) for the Flow examples). The
   secret is shown once and goes to the client's secret store, never to a ticket
   or the repository.
3. Update each script or client with the Ostia endpoint and key, then make one
   read-only request. Verify the Workspace and scope:
   ```sh
   curl -sS "$OSTIA_API_URL/workspace/principal" -H "authorization: Bearer $OSTIA_KEY"
   ```
4. MCP: consent each MCP client at the Ostia MCP endpoint and record the grant
   id.
5. MySQL client and proxy: confirm the proxy status reports the upstream
   reachable, then connect through the proxy:
   ```sh
   curl -fsS -H "x-proxy-status-token: $PROXY_STATUS_TOKEN" \
     "$PROXY_STATUS_URL/proxy/status?probe=1"
   mysql -h 127.0.0.1 -P 3307 -u <user> -p -e 'SELECT 1'
   ```
   `$PROXY_STATUS_URL` is the proxy status listener (port 3308 by default) and
   `$PROXY_STATUS_TOKEN` is the token the API uses; both come from the secret
   store. `-p` prompts for the password; the proxy forwards it and stores
   nothing. From a workstation, open the tunnel first, as in
   [the proxy runbook](./proxy.md).
6. Provider-native tokens (for example Cloudflare R2) are issued through the
   Provider Flow. This needs the real Provider credential:
   **PENDING (maintainer)**.

### Checkpoint 2

Proceed to step 3 only when all are true:

- [ ] Each client uses an Ostia-issued key or grant and made one read-only request.
- [ ] Proxy status is reachable and the upstream is reachable; the MySQL client works through it.
- [ ] No secret was written to a ticket, the repository or a log.

If the checkpoint fails, the write point is **L1** (no client uses the new key
yet) or **L2** (clients switched, read-only only). See the decision table.

## Step 3 - Start the scheduler

Goal: exactly one Ostia scheduler dispatches background work.

1. Set `OSTIA_COLLECTOR=1` on the API. Every replica that has it competes for the
   writer lock and exactly one measures; the others stay on standby and take over
   if it dies. Confirm from a second database session that the lock is held:
   ```sh
   psql "$DATABASE_URL" -c "SELECT pg_try_advisory_lock(hashtext('ostia:collector:writer')) AS acquired;"
   ```
   `acquired` must be false. If it is true, no scheduler holds the lock: the
   one-shot psql session releases the probe when it exits (in an interactive
   session, run `SELECT pg_advisory_unlock(hashtext('ostia:collector:writer'));`
   first) and the scheduler is not running.
2. Start a second API replica with the flag as a contention check: it must stay
   on standby and write nothing. The same probe is automated:
   `bun scripts/cutover/preflight.mjs --database-url "$DATABASE_URL" --expect one`.
   The lock is `src/platform/jobs/writer-lock.ts` in the API, taken by the quota
   collector scheduler ([analytics](../architecture/analytics.md#the-collector-that-writes-it)).

### Checkpoint 3

- [ ] Exactly one scheduler holds the writer lock; a second one refuses.

If the checkpoint fails, stop the scheduler (the lock frees itself when its
session ends). This is **L5**.

## Step 4 - Smoke in order

Run the checks in this order and do not skip ahead. The launch lead runs the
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
| 6   | Gateway key            | The gateway key reaches the expected operation and nothing else.             | Request id               |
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

The first write through Ostia is **L3**. A failed smoke after it goes to the
decision table with reconciliation first.

## Step 5 - Sign-off and close

Goal: the tester signs off and the evidence is complete.

1. The tester signs off the subdomain and the list of clients.
2. Record every write point reached (and any rollback decision) in the launch
   record.
3. Confirm one scheduler writer, collector freshness, job queue and error rate
   for a stabilization window ([observability](./observability.md)).
4. Generate the handoff report (see [After the launch](#after-the-launch)) and
   hand off to [#80](https://github.com/The-Resonance-Team/ostia/issues/80).

### Checkpoint 5 - the launch gate

- [ ] The tester signed off the subdomain and the clients.
- [ ] Exactly one scheduler writer; the collector is fresh under it.
- [ ] Smoke passed in order, or each PENDING has an owner the product owner accepted.
- [ ] The handoff report is started.

## Rollback decision table

Rule: **before a new write**, rollback means revoking the new key and stopping
the scheduler. **After a new write**, reconcile Run state, upstream effects and
grants before rolling back. If rollback would create drift that cannot be
reconciled, continue forward-fixing on Ostia instead.

| Point | Situation                            | Default decision        | Action                                                                                                                               | Reconcile first                            | Decides       | Informs       |
| ----- | ------------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ | ------------- | ------------- |
| L0    | Before step 2                        | Abort                   | Stop. No client uses Ostia.                                                                                                          | Nothing                                    | Launch lead   | Product owner |
| L1    | New key or grant issued, unused      | Rollback                | Revoke the new key or grant.                                                                                                         | Nothing                                    | Launch lead   | Product owner |
| L2    | Clients switched, read-only smoke    | Rollback                | Revoke the key; the client stops using Ostia. Confirm no Run or upstream effect used it.                                             | Confirm no Run or upstream effect          | Launch lead   | Tester        |
| L3    | First Ostia write or upstream effect | Reconcile, then choose  | Stop clients and scheduler. Reconcile Runs, upstream effects, grants and quota. If consistent, revoke and stop; if not, forward-fix. | Yes: Runs, upstream effects, grants, quota | Product owner | Tester        |
| L4    | Provider-native token issued         | Forward-fix             | Revoke at the Provider and reissue through the Provider Flow.                                                                        | Provider token state, consumer             | Product owner | Tester        |
| L5    | Scheduler started                    | Rollback or forward-fix | Stop the scheduler (the lock frees itself) and confirm the lock is free. Restart only after the cause is understood.                 | Collector timestamps, advisory-lock probe  | Product owner | Tester        |

Rollback triggers (any of): a failed smoke that blocks the next step, wrong
Workspace or scope, 5xx or readiness alert sustained, double scheduler writer,
quota or Run mismatch that cannot be explained, upstream effect that cannot be
reconciled, or the tester losing access.

Every rollback is recorded in the launch record with time, point, reason and
owner. A double-writer observation is an incident, not a rollback detail.

## After the launch

- Monitor the admin path, collector freshness, job queue, backup age and proxy
  status for the stabilization window; owners are `platform-oncall` and
  `release-owner`.
- #80 verifies and writes the handoff report with the tester's sign-off.
  Re-run the writer and collector probes and build the skeleton with
  `bun scripts/cutover/post-cutover.mjs --database-url "$DATABASE_URL" --report-out <private-path>`.

## PENDING summary

| Item                                                        | Why                                          | Owner            | Unblocked by                                         |
| ----------------------------------------------------------- | -------------------------------------------- | ---------------- | ---------------------------------------------------- |
| Staging bring-up: domain, IdP, TLS, managed PostgreSQL PITR | Not provisioned                              | Platform/release | [staging runbook](./staging.md) activation checklist |
| Ostia KMS keyring                                           | Secret store                                 | Maintainer       | **PENDING (maintainer)**                             |
| Production environment values and secrets                   | GitHub environment                           | Maintainer       | Staging runbook setup table                          |
| Pre-flight and smoke on real staging                        | Staging and real credentials not provisioned | Platform/release | Staging runbook activation checklist                 |
| Provider-native token credentials                           | Real Provider account                        | Maintainer       | **PENDING (maintainer)**                             |
| Managed PITR restore drill                                  | Paid managed instance                        | Platform/release | **PENDING (staging)**                                |

## Open questions

- Whether the tester's MySQL client can move to the Ostia proxy without
  dropping its in-flight connections.
