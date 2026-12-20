# Staging bring-up and cutover readiness checklist

> Status: **living checklist**. It gathers the PENDING items of the Wave 0-9
> map ([#1](https://github.com/The-Resonance-Team/ostia/issues/1)) into one
> ordered bring-up for staging and the Hub-to-Ostia cutover.
> Companion runbooks: [staging](./staging.md), [cutover](./cutover.md),
> [proxy](./proxy.md), [observability](./observability.md),
> [SLO](./slo.md) and [subdomain onboarding](../onboarding/subdomain.md).
> This document is public: it contains no secret, no real hostname and no
> customer data. Values only the maintainer has are `<placeholders>`.

## How to use this checklist

- Work top to bottom. Phases A-D make staging possible, E-G prove it, H is
  cutover day and I closes the loop.
- Every item has the same four fields: what to do, **Owner**, **Evidence** and
  **Blocks**. "Blocks" names the wave or cutover step the item unblocks.
- Owners are **Maintainer** (accounts, credentials, secret stores),
  **Platform** (release, platform and worker engineering) and **Tester** (the
  beta user). The runbooks' finer roles (Product owner, cutover lead, data
  owner) are kept where they decide, for example `Platform (release)` or
  `Maintainer (Hub admin)`.
- A PENDING item without an owner is a defect. Never fake a pass: a check that
  cannot run reports PENDING with the steps that enable it.
- Evidence is collected first in `.scratch/` (gitignored). Durable evidence
  goes to the private cutover record or the secret-managed bucket; a PR or the
  handoff report carries only the redacted excerpt (identifiers, request ids,
  fingerprints and counts, never a value).

## Conventions

Export the non-secret placeholders from the private cutover record; never
commit them:

```sh
export BASE_DOMAIN='<base domain>'
export WORKSPACE_HOST='<workspace-slug>.<base domain>'
export OSTIA_API_URL='<api origin>'
```

```sh
mkdir -p '.scratch/bringup'
```

The remaining variables come from the secret store or the GitHub environment,
never from a file in this repository: `DATABASE_URL`, `COOKIE`,
`ZONE_ID`, `CF_API_TOKEN`, `ORIGIN_IP`, `PROXY_STATUS_URL`,
`PROXY_STATUS_TOKEN`, `OSTIA_KEY`, `OSTIA_EXPORT_KEY`, `OSTIA_KMS_KEYS`,
`OSTIA_KMS_ACTIVE_KEY`, `OSTIA_IMPORT_HUB_STATE_KEY`,
`OSTIA_IMPORT_HUB_MASTER_KEY` and `CONTROL_MCP_BRIDGE_TOKEN`.

Status markers are the handoff report's: **PASS** (done with evidence),
**PENDING** (not done; owner and enabler named), **FAIL** (attempted and
failed; the cutover decision table decides) and **N/A** (reviewed, does not
apply, with a reason).

**Definition of done.** Staging is up when G2 and G3 have no FAIL. The
environment is cutover-ready when G4 and the H preconditions pass. The task is
closed when I1 and I2 are accepted.

## Phase summary

Effort is indicative engineering time, excluding provider waits (DNS
propagation, account review, PostgreSQL provisioning); cutover day is one
scheduled window.

| Phase | Scope                       | Owner                                  | Estimated effort     | Unblocks                                     |
| ----- | --------------------------- | -------------------------------------- | -------------------- | -------------------------------------------- |
| A     | Accounts and access         | Maintainer                             | 0.5-1 day            | B, C, D, E; every later phase                |
| B     | Domain and DNS              | Platform + Maintainer                  | 0.5 day              | E, G; cutover steps 1 and 4                  |
| C     | Platform                    | Platform + Maintainer                  | 1-2 days             | G, H; Wave 8 production readiness            |
| D     | Keyrings                    | Maintainer                             | 0.5 day              | G4, H step 2                                 |
| E     | Identity                    | Maintainer + Tester                    | 0.5-1 day            | G3, H step 1                                 |
| F     | Product gaps before cutover | Platform (worker) + Platform (release) | 3-5 days             | H steps 2.10, 3.4, 3.7; smoke checks 8-9; I1 |
| G     | Drills                      | Platform (release)                     | 1-2 days             | H; Wave 8 gate                               |
| H     | Cutover day                 | Product owner + Platform + Tester      | one window           | I; Wave 9 gate (#18)                         |
| I     | After                       | Product owner + Maintainer + Platform  | 0.5 day + follow-ups | Wave 10                                      |

## Map PENDING coverage

Every distinct PENDING workstream of the map appears once below. Where the map
repeats the same work at several gates (staging bring-up is named at Wave 1,
Wave 7 and Wave 8), the "Map item" cell lists every mention it absorbs, so no
item is dropped and none is counted twice. Wave-gate entries that bundle
several workstreams are split into the rows they name.

| ID  | Map PENDING item (every source mention)                                                                                                                                      | Handled by              | Owner                             | Evidence                                         | Unblocks                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------- | ------------------------------------------------ | ---------------------------------- |
| M1  | Staging bring-up: domain, DNS, identity provider, wildcard TLS, managed PostgreSQL with PITR (Not yet specified #1; Wave 1 gate; Wave 7 #1 and #6; Wave 8 gate staging part) | B1-B5, C1-C2, E1-E4, G2 | Platform (release) + Maintainer   | Phase B-E evidence files; G2 verdict             | Cutover steps 1 and 4; Wave 8 gate |
| M2  | Managed point-in-time restore drill with RTO/RPO (Wave 7 #2; Wave 8 gate production drill)                                                                                   | G1                      | Platform (release)                | Dated drill record with RTO and RPO              | H preconditions; Wave 8 gate       |
| M3  | Real source keys, snapshot export key and Ostia KMS keyring (Wave 7 #3)                                                                                                      | D1-D3                   | Maintainer                        | Ledger operator-input rows with availability     | G4; H step 2                       |
| M4  | Scheduler single-writer lock in the product (Wave 7 #4; Not yet specified #3, scheduler half; Wave 9.3, scheduler-lock part)                                                 | F1                      | Platform (worker)                 | Preflight scheduler-writer PASS; contention log  | H step 3.7; smoke check 9; I1      |
| M5  | Native revocations and key reissue at cutover (Wave 7 #5; Not yet specified #3, key-reissue half)                                                                            | H3, H5                  | Maintainer + Platform (release)   | Ledger rows revoked at each issuer with evidence | H checkpoint 5; I1                 |
| M6  | Production-scale measurement (Wave 7 #7)                                                                                                                                     | G6                      | Platform (release)                | Staging durations table                          | I8; H                              |
| M7  | Cutover day execution: staging rehearsal, credentials, tester sign-off (Wave 9.3, cutover-day part)                                                                          | G4, H1-H6               | Product owner + Platform + Tester | Wave 7 staging report; checkpoints 1-5; sign-off | Wave 9 gate (#18); Wave 10         |
| M8  | Invite or self-signup for beta, and abuse limits (Not yet specified #2)                                                                                                      | E5, I9                  | Product owner                     | Admission decision; abuse-policy revision        | Beta opening; Wave 10              |
| M9  | SLO and cost targets after the spike results (Not yet specified #4)                                                                                                          | I8                      | Product owner + Platform          | Updated SLO/cost decision                        | Wave 10 planning                   |
| M10 | Oracle Cloud scope of the 8 drift paths from Wave 0.1 (Not yet specified #5)                                                                                                 | I10                     | Platform (API/data)               | Provenance mapping update                        | Release completeness               |
| M11 | Where Control state's D1 migrations live through Wave 7 (Not yet specified #6)                                                                                               | I11                     | Platform (API/data)               | Recorded decision in the map or an ADR           | Release completeness               |
| M12 | Ownership of MCP remote OAuth and the TCP proxy (Not yet specified #7)                                                                                                       | I12                     | Product owner                     | CODEOWNERS or ownership note                     | Long-term operations               |
| M13 | Where the access-flows policy runtime lives in the new repository (Not yet specified #8)                                                                                     | I13                     | Platform (API/data)               | ADR or architecture note                         | Policy maintenance                 |
| M14 | Finalize uncommitted Oracle Cloud infrastructure edits before pinning the release SHA (Not yet specified #9)                                                                 | I14                     | Platform + Maintainer             | Clean Hub checkout at the pinned SHA             | Release SHA pinning                |
| M15 | OCI tenancy: reuse Hub's MySQL/Vault/ONS/tunnel or separate (Not yet specified #10)                                                                                          | I15                     | Platform + Maintainer             | ADR decision                                     | Production data plane              |
| M16 | Redirect handling at the Hub baseline: adapters follow redirects instead of `redirect: error` (Not yet specified #11)                                                        | I16                     | Platform (API/data)               | Ported adapter tests                             | Provider correctness               |

The map's remaining open questions that are not PENDING work (for example
whether deferred `default` Account reviews resolve by reconnect) are collected
under [Open questions](#open-questions).

## Phase A - Accounts and access

### A1. Confirm GitHub organization and repository admin access

Check that the maintainer can administer `The-Resonance-Team/ostia`: create
environments, dispatch workflows and merge PRs.

```sh
gh auth status
gh api 'repos/The-Resonance-Team/ostia' --jq '.permissions'
gh api 'user/memberships/orgs/The-Resonance-Team' --jq '.role'
```

- **Owner:** Maintainer
- **Evidence:** the three outputs in `.scratch/bringup/a1-github.txt`, showing
  `admin: true` and an org role of `admin` or a team grant that can manage
  environments.
- **Blocks:** every phase; the deploy workflow, the GitHub environments and the
  PR flow all live in the repository.

### A2. Cloudflare account and API token

Use one Cloudflare account for the beta zone. Create an API token limited to
`Zone:DNS:Edit` for that zone (and `Account` read or R2 permissions only if the
native R2 key path is exercised). Record the account and token in the private
cutover record; never in this repository.

- **Owner:** Maintainer
- **Evidence:** a redacted screenshot of the token's permissions and a note of
  which zone it is scoped to; the DNS call in B3 is the functional test.
- **Blocks:** B2-B4, C1, H.

### A3. Fly.io account and organization

Confirm access to the Fly.io organization that will run the beta bundle
(ADR 0019). Record `<fly-org>` and later `<fly-app>` in the private cutover
record. The repository has no adapter yet; `infra/<environment>/deploy.sh` is
where the automation lands (C6), so this step is done in the platform console.

- **Owner:** Maintainer
- **Evidence:** a redacted console screenshot showing the organization and the
  Singapore region choice; the values stay in the private record.
- **Blocks:** C1, C6, C7.

### A4. Decide the identity provider (open)

No identity provider is chosen in the repository yet; the map lists it as not
yet specified. ADR 0022 fixes the requirements: an OAuth/OIDC authorization-code
client with **exactly one** registered redirect URI on the apex (no wildcard),
an identity session on the apex and a host-only tenant session after the
handoff. Record the decision (an ADR is preferred) with the provider, the
issuer URL and who owns the tenant.

- **Owner:** Maintainer (decision with Product owner)
- **Evidence:** the decision text, `<idp-issuer>` and the client-id reference
  (never the secret) in the private record.
- **Blocks:** E1-E4, G3, H step 1.

### A5. Decide KMS custody and the secret store

The KMS provider is not chosen in the repository: the API reads its keyring
from `OSTIA_KMS_KEYS` and `OSTIA_KMS_ACTIVE_KEY`
([workspace identity](../architecture/workspace-identity.md)), while the
environment manifest reserves `KMS_KEY_ID` as the deployment reference. Decide
which KMS or secret manager backs those values, where key material is
custodied, who can read it and how it is handed to the operator during the
cutover window. Record how `KMS_KEY_ID` maps to the keyring (see D3).

- **Owner:** Maintainer
- **Evidence:** the custody decision in the private record; the secret names
  (not values) visible through the GitHub environment API in C4.
- **Blocks:** C4, C5, D1-D5.

## Phase B - Domain and DNS

### B1. Choose and record the beta domain

Pick the domain the organization owns for the beta and set
`OSTIA_BASE_DOMAIN` to it. The repository examples use reserved `.invalid`
hosts only; the real domain never enters this repository.

- **Owner:** Maintainer (with Product owner)
- **Evidence:** the domain in the private cutover record and the
  `OSTIA_BASE_DOMAIN` variable name under the staging environment (C4).
- **Blocks:** B2-B5, E2-E4, G2-G3.

### B2. Create the Cloudflare zone

Add the domain as a zone in the Cloudflare account (A2) and record
`$ZONE_ID` in the private record.

- **Owner:** Platform
- **Evidence:** a redacted zone screenshot or the zone id in the private
  record; never the zone id in a commit.
- **Blocks:** B3, B4.

### B3. Add the wildcard (and apex) record for tenant hosts

The wildcard answers every Workspace host; no per-user record is created
([subdomain onboarding](../onboarding/subdomain.md)). Run the DNS command from
the Wave 1.3 spike, with values from the private record:

```sh
export OSTIA_DOMAIN='<base domain>'
dig +short "*.${OSTIA_DOMAIN}"
curl -s -X POST "https://api.cloudflare.com/client/v4/zones/${ZONE_ID}/dns_records" \
  -H "Authorization: Bearer ${CF_API_TOKEN}" \
  -H "Content-Type: application/json" \
  --data "{\"type\":\"A\",\"name\":\"*\",\"content\":\"${ORIGIN_IP}\",\"proxied\":true}"
```

Use an `A`/`AAAA` record to the platform ingress, or the platform's `CNAME`
target when it publishes one (record which). Repeat with `"name":"@"` for the
apex sign-in surface.

- **Owner:** Platform
- **Evidence:** `dig +short "*.${OSTIA_DOMAIN}"` and
  `dig +short "${OSTIA_DOMAIN}"` before and after, plus the Cloudflare API
  answer (`"success": true`) saved in `.scratch/bringup/b3-dns.json`.
- **Blocks:** E2-E4, G2-G3; cutover steps 1.4 and 4 (login).

### B4. Confirm TLS for the apex and the wildcard

Cloudflare Universal SSL covers the apex and first-level wildcards; a custom
origin certificate needs DNS-01 access for renewal (ADR 0022). Verify with the
commands from the subdomain runbook:

```sh
dig +short "$WORKSPACE_HOST"
curl -sS -o /dev/null -w '%{http_code}\n' "https://$WORKSPACE_HOST/"
```

Expect the wildcard address and HTTP 200 once the app is deployed (C7); before
that, a TLS handshake that presents the wildcard certificate is the evidence.

- **Owner:** Platform
- **Evidence:** the `curl` status, the certificate subject/expiry from the
  browser or the platform console, and later the blackbox TLS probe (G5).
- **Blocks:** E3-E4, G3, H step 1.5.

### B5. Configure the apex sign-in host

The apex is the sign-in surface and the only registered callback host
(ADR 0022). In the staging environment set at least:

```text
OSTIA_BASE_DOMAIN=<base domain>
OSTIA_PUBLIC_SCHEME=https
OAUTH_REDIRECT_URL=https://<base domain>/auth/callback
```

Decide `OSTIA_TRUST_PROXY` from the ingress: keep it off unless the platform
forwards `X-Forwarded-Host`, and record why. Keep `OSTIA_SECURE_COOKIES` on in
staging and production.

- **Owner:** Platform
- **Evidence:** the variable names through the environment API (C4) and the
  apex sign-in redirect observed in E3.
- **Blocks:** E1-E3.

## Phase C - Platform

### C1. Create the Fly.io app in Singapore

Create the app (and any Machines) in the Singapore region (ADR 0019, ADR 0021)
in the organization from A3. Record `<fly-app>` and the platform region code in
the private record.

- **Owner:** Platform
- **Evidence:** a redacted console screenshot showing the app and the Singapore
  region; the private record entry.
- **Blocks:** C2, C6, C7.

### C2. Provision managed PostgreSQL with PITR

Provision managed PostgreSQL in Singapore, reachable from the app over the
private network, with point-in-time restore and a daily logical dump
(ADR 0020). Check the plan's connection, storage and PITR limits before
purchase. Store the connection string as `DATABASE_URL` (secret) and verify:

```sh
psql "$DATABASE_URL" -c 'SELECT version();'
```

- **Owner:** Platform
- **Evidence:** the plan/limits and PITR retention screenshot, the `psql`
  output and the `DATABASE_URL` secret name (never the value).
- **Blocks:** C9, G1, G4, H.

### C3. Create the GitHub environments

Under **Settings -> Environments**, create `staging` (no required reviewers,
deployment branches limited to `main`) and `production` (required reviewers,
same branch limit) as described in the [staging runbook](./staging.md). Verify:

```sh
gh api 'repos/The-Resonance-Team/ostia/environments' --jq '.environments[].name'
```

- **Owner:** Maintainer
- **Evidence:** the command output showing `staging` and `production`, plus a
  screenshot of the production protection rules.
- **Blocks:** C4, C5, C7.

### C4. Fill the staging variables and secrets

Add the values to the `staging` environment (Settings -> Environments). The
names are fixed by `infra/environments/environments.json`, the example files
and the runbooks; the values never leave the secret store.

Deployment values (GitHub environment):

| Name                           | Kind     | Source                                                      | Notes                                         |
| ------------------------------ | -------- | ----------------------------------------------------------- | --------------------------------------------- |
| `OSTIA_ENV`                    | variable | `environments.json`                                         | `staging`                                     |
| `OSTIA_API_URL`                | variable | `environments.json`                                         | real staging API origin                       |
| `OSTIA_WEB_URL`                | variable | `environments.json`                                         | real staging web origin                       |
| `DATABASE_URL`                 | secret   | `environments.json`                                         | staging PostgreSQL only                       |
| `KMS_KEY_ID`                   | secret   | `environments.json`                                         | deployment reference to the keyring (D3)      |
| `OAUTH_CLIENT_ID`              | secret   | `environments.json`                                         | staging IdP client                            |
| `OAUTH_REDIRECT_URL`           | variable | `environments.json`                                         | `https://<base domain>/auth/callback`         |
| `IMAGE_REPOSITORY`             | variable | `environments.json`                                         | staging image repository                      |
| `OSTIA_LOG_FORMAT`             | variable | `environments.json`                                         | `json`; the only key allowed to share a value |
| `OSTIA_DEPLOY_ENABLED`         | variable | [staging runbook](./staging.md)                             | `false` until C6, `true` for C7               |
| `OSTIA_BETA_ADMIN_TOKEN`       | secret   | `staging.env.example`                                       | bearer token of the beta admin surface        |
| `OSTIA_ACCOUNT_RETENTION_DAYS` | variable | `staging.env.example`                                       | default 30                                    |
| `OSTIA_EXPORT_TTL_SECONDS`     | variable | `staging.env.example`                                       | default 86400                                 |
| `OSTIA_BASE_DOMAIN`            | variable | [workspace identity](../architecture/workspace-identity.md) | the one accepted suffix                       |
| `OSTIA_PUBLIC_SCHEME`          | variable | workspace identity                                          | `https`                                       |
| `OSTIA_TRUST_PROXY`            | variable | workspace identity                                          | decide from the ingress (B5)                  |
| `OSTIA_SECURE_COOKIES`         | variable | workspace identity                                          | on                                            |
| `OSTIA_SESSION_TTL_SECONDS`    | variable | workspace identity                                          | default 43200                                 |
| `OSTIA_IDENTITY_TTL_SECONDS`   | variable | workspace identity                                          | default 600                                   |
| `OSTIA_HANDOFF_TTL_SECONDS`    | variable | workspace identity                                          | default 60                                    |
| `OSTIA_KMS_KEYS`               | secret   | workspace identity (D3)                                     | JSON keyring; never in a file                 |
| `OSTIA_KMS_ACTIVE_KEY`         | variable | workspace identity (D3)                                     | active version, for example `v1`              |
| `PROXY_STATUS_URL`             | variable | [proxy runbook](./proxy.md)                                 | status listener origin                        |
| `PROXY_STATUS_TOKEN`           | secret   | proxy runbook                                               | shared with the proxy host config             |

Operator-only values, used from the shell or the secret store and never stored
in a GitHub environment: `OSTIA_EXPORT_KEY`,
`OSTIA_IMPORT_HUB_STATE_KEY`, `OSTIA_IMPORT_HUB_MASTER_KEY`,
`CONTROL_MCP_BRIDGE_TOKEN`, `OSTIA_SMOKE_BASE_URL`,
`OSTIA_SMOKE_SESSION_COOKIE`, `OSTIA_SMOKE_GATEWAY_KEY`,
`OSTIA_SMOKE_DATABASE_URL`, `OSTIA_SMOKE_WORKSPACE_HOST`,
`OSTIA_SMOKE_APEX_HOST`, `OSTIA_SMOKE_TENANT_HOST`. The proxy host file
(`/etc/ostia/proxy.env`) holds `PROXY_HOST`, `PROXY_PORT`, `MYSQL_TARGET`,
`PROXY_CONNECT_TIMEOUT_MS`, `PROXY_METRICS_HOST`, `PROXY_METRICS_PORT` and
`PROXY_STATUS_TOKEN` (C10).

- **Owner:** Maintainer
- **Evidence:** names only:
  `gh api 'repos/The-Resonance-Team/ostia/environments/staging/variables' --jq '.variables[].name'`
  and the same for `secrets`, saved in `.scratch/bringup/c4-staging-env.txt`.
- **Blocks:** C7, G2-G4, H.

### C5. Fill the production variables and secrets

Repeat C4 for the `production` environment with production-only values. No key
may share a value between the environments except `OSTIA_LOG_FORMAT`
(`environments.json`); never copy a production credential into staging or the
other way around.

- **Owner:** Maintainer
- **Evidence:** the production variable and secret-name lists from the same
  `gh api` queries (never the values), plus the environment separation check in
  C8.
- **Blocks:** H (production steps 1 and 5), I1.

### C6. Add the deploy adapter

Write an idempotent `infra/<environment>/deploy.sh` that receives
`OSTIA_ENVIRONMENT` and `RELEASE_SHA` (see `scripts/deploy/deploy.mjs`) and
deploys the API, web, worker and proxy containers on the platform. Until it
exists the deploy script refuses to fake a deploy:

```sh
bun scripts/deploy/deploy.mjs --environment staging --sha <candidate-sha>
```

- **Owner:** Platform
- **Evidence:** the adapter PR and a local dry run: the refusal before, then
  `{"event":"deploy.start"}` and `{"event":"deploy.complete"}` after.
- **Blocks:** C7.

### C7. Run the first staging deploy and smoke it

Dispatch the deploy workflow (staging also runs automatically after a
successful `release` on main) and keep the smoke evidence:

```sh
gh workflow run deploy.yml --repo The-Resonance-Team/ostia \
  -f environment=staging -f release-sha=<candidate-sha>
bun scripts/deploy/smoke.mjs --base-url "$OSTIA_API_URL" --sha <candidate-sha>
```

- **Owner:** Platform
- **Evidence:** the workflow run URL, the `smoke.ok` JSON line and the
  `staging-evidence` artifact.
- **Blocks:** G2-G3, H step 1.

### C8. Check environment separation

```sh
bun scripts/ci/check-environments.mjs
```

The last line must read `Staging and production are declared separately with
fake values only.` The same check runs in CI and in the deploy job.

- **Owner:** Platform
- **Evidence:** the command output in `.scratch/bringup/c8-environments.txt`.
- **Blocks:** H (no shared credentials between environments).

### C9. Run the migration job

The deploy workflow runs `(cd apps/worker && bun run migrate)` with
`DATABASE_URL` before deploying. For a manual run:

```sh
cd apps/worker
bun run migrate
psql "$DATABASE_URL" -c 'SELECT count(*) FROM schema_migrations;'
```

- **Owner:** Platform
- **Evidence:** the migration log (advisory-locked, transactional,
  checksum-verified) and the `schema_migrations` count.
- **Blocks:** G2, G4, H.

### C10. Deploy the MySQL proxy

Deploy `apps/proxy` as its own process or container in the same private network
as MySQL (never publicly reachable), following the [proxy runbook](./proxy.md).
Install the host configuration from the checked-in example, then generate and
share the status token:

```sh
cd apps/proxy
sudo install -d -m 0750 -o ostia -g ostia /etc/ostia
sudo install -m 0600 -o ostia -g ostia deploy/proxy.env.example /etc/ostia/proxy.env
openssl rand -hex 32
```

Edit `/etc/ostia/proxy.env`: private `MYSQL_TARGET`, bind addresses and the
generated `PROXY_STATUS_TOKEN` (the same value goes to the API as
`PROXY_STATUS_TOKEN`). Then verify:

```sh
TOKEN=$(sudo sed -n 's/^PROXY_STATUS_TOKEN=//p' /etc/ostia/proxy.env)
curl -fsS -H "x-proxy-status-token: $TOKEN" http://127.0.0.1:3308/health
curl -fsS -H "x-proxy-status-token: $TOKEN" 'http://127.0.0.1:3308/proxy/status?probe=1'
```

- **Owner:** Platform
- **Evidence:** the `/health` JSON and the `/proxy/status` JSON with
  `upstream.reachable` true, in `.scratch/bringup/c10-proxy.json`.
- **Blocks:** F2, G3 (proxy check), H.

## Phase D - Keyrings

### D1. Make the Hub source key material available

For the cutover window, the Hub state key and the Hub Credentials document
master key must be readable from the secret store. They are operator inputs in
the [key ledger template](../migration/wave9/key-ledger-template.md); record
availability, never the values.

- **Owner:** Maintainer
- **Evidence:** the ledger's operator-input rows marked available with a
  timestamp and the secret-store path (not the key).
- **Blocks:** G4, H step 2.

### D2. Create and store the snapshot export key

Generate a random passphrase of at least 16 characters (the export tool's
documented minimum) into the secret store as `OSTIA_EXPORT_KEY`. It encrypts the
snapshot in [Wave 7.1](../migration/wave7/01-export.md) and decrypts it in the
import; the manifest records the KDF parameters, never the key.

- **Owner:** Maintainer
- **Evidence:** the ledger row for `OSTIA_EXPORT_KEY` with its location and an
  export manifest showing the KDF parameters.
- **Blocks:** G4, H step 2.

### D3. Create the Ostia KMS keyring v1

Generate a 256-bit key for version `v1` and set it in the deployment secret
store as `OSTIA_KMS_KEYS` (a JSON object of version to base64url key) with
`OSTIA_KMS_ACTIVE_KEY=v1`. Explain in the private record how `KMS_KEY_ID`
(C4) refers to this keyring; the API reads the keyring from the environment
([workspace identity](../architecture/workspace-identity.md)).

- **Owner:** Maintainer
- **Evidence:** the key version names in the environment (never the key), and
  an import audit row with `toKeyVersion: v1` from G4.
- **Blocks:** G4, H step 2.

### D4. Write and exercise the rotation procedure

Rotation keeps the old version configured while rows move: add the new version
to `OSTIA_KMS_KEYS`, set `OSTIA_KMS_ACTIVE_KEY` to it, then re-seal each
Credential through `CredentialStore.rotate` (`apps/api/src/platform/credentials/credential-store.ts`),
which bumps the row version and audits `credential.rotate` with the from/to
versions. Remove an old version only when no row uses it. A CLI or admin action
that rotates every row is not wired yet; track it as a gap with Platform
(API/data).

- **Owner:** Maintainer (with Platform)
- **Evidence:** audit rows showing from/to versions for the drill, and the
  count of rows still on the old version (query recorded with the drill).
- **Blocks:** H (rollback readiness), Wave 10 operations.

### D5. Write and exercise the recovery procedure

`recover` restores a ciphertext-only Credential backup under the active key
version. A missing key version, a KMS failure or a failed authentication must
throw; the API answers 503 and audits the failed read. Drill it on a scratch
database: copy the backup, recover, and confirm the value authenticates and the
audit records `credential.recover`.

- **Owner:** Maintainer
- **Evidence:** the backup reference, the `credential.recover` audit id and the
  recovered row's metadata (never the value).
- **Blocks:** H (rollback readiness), I1.

## Phase E - Identity

### E1. Create the identity-provider client

With the provider decided in A4, create one OAuth/OIDC client for the apex
sign-in. Store the client id as `OAUTH_CLIENT_ID` (secret) in both environments;
the client secret goes in the IdP's own secret store or the deployment secret
store, never in this repository.

- **Owner:** Maintainer
- **Evidence:** a redacted client-configuration screenshot and the
  `OAUTH_CLIENT_ID` secret name (not its value).
- **Blocks:** E2-E4.

### E2. Register exactly one redirect URI

Register `https://<base domain>/auth/callback` at the provider and set
`OAUTH_REDIRECT_URL` to the same value. No wildcard, no tenant host: the apex
exchanges the identity code and hands a single-use code to the tenant host
(ADR 0022).

- **Owner:** Maintainer
- **Evidence:** the provider's redirect-URI screenshot and the environment
  variable name.
- **Blocks:** E3, G3, H step 1.

### E3. Two-user sign-in test (alice/bob)

First the automated host-isolation test, locally only: the API fixture drops
and rebuilds its own database on the server `DATABASE_URL` points at, so never
point it at staging. Use a local PostgreSQL where the role can create
databases:

```sh
cd apps/web
DATABASE_URL='postgres://ostia:ostia@127.0.0.1:5432/ostia_test' bun run test:e2e auth-hosts.spec.ts
```

It signs alice into `alice.ostia.test` and bob into `bob.ostia.test` (Playwright
maps the hosts to 127.0.0.1) and asserts each session sees only its own
Workspace. Then repeat on staging with two invited users (E5) and record the
session check for each:

```sh
curl -sS "https://$WORKSPACE_HOST/workspace/current" -b "$COOKIE"
```

- **Owner:** Tester (with Platform)
- **Evidence:** the Playwright HTML report for `auth-hosts.spec.ts`, and two
  staging curl bodies showing different Workspace slugs with their request ids.
- **Blocks:** G3, H step 1.

### E4. Host-only session check

Confirm the tenant cookie is `ostia_session` with `Path=/; HttpOnly;
SameSite=Lax; Secure` and **no `Domain` attribute**, and that a cookie copied to
another tenant host is not accepted (the e2e test does exactly this). The
session user must also match the host's Workspace.

- **Owner:** Platform
- **Evidence:** a browser devtools cookie screenshot and the passing
  `auth-hosts.spec.ts` assertion names.
- **Blocks:** H step 1.5.

### E5. Admit the tester

Set `OSTIA_BETA_ADMIN_TOKEN` (C4) and create the tester's access. Invite:

```sh
curl -sS -X POST "https://$BASE_DOMAIN/beta/admin/invites" \
  -H "Authorization: Bearer $OSTIA_BETA_ADMIN_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"email":"<tester-email>","note":"first cohort"}'
```

Send `https://<base domain>/auth/sign-in?invite=<token>` to the tester through a
private channel; the token is shown once and is never recorded. For a known
identity, `POST /beta/admin/provision` takes the issuer, subject, email and
Workspace name ([subdomain onboarding](../onboarding/subdomain.md)). List and
revoke invites with `GET /beta/admin/invites` and
`POST /beta/admin/invites/{id}/revoke`.

- **Owner:** Maintainer (with Product owner)
- **Evidence:** the invite id and email (never the token) and the tester's
  confirmation that sign-in worked. The invite/self-signup decision itself is
  I9.
- **Blocks:** E3 (staging), H step 1.

## Phase F - Product gaps before cutover

### F1. Implement the scheduler single-writer lock

The worker's scheduler is still a stub, so the advisory-lock handoff exists
only in the Wave 7 rehearsal. Implement `ostia:collector:writer` in the real
scheduler: at most one session holds it, a second scheduler must exit without
writing, and the lock is released when the process exits. The probe SQL is in
`scripts/cutover/lib.mjs`. Verify:

```sh
bun scripts/cutover/preflight.mjs --database-url "$DATABASE_URL" --expect one
psql "$DATABASE_URL" -c "SELECT pg_try_advisory_lock(hashtext('ostia:collector:writer')) AS acquired;"
```

`acquired` must be false while the scheduler runs. Start a second scheduler
once as a contention check; it must exit without writing.

- **Owner:** Platform (worker)
- **Evidence:** the `[PASS] scheduler-writer` line, and the second scheduler's
  log showing it refused to write.
- **Blocks:** H step 3.7, smoke check 9, I1.

### F2. Check the MySQL client and proxy path

With the proxy from C10:

```sh
curl -fsS -H "x-proxy-status-token: $PROXY_STATUS_TOKEN" \
  "$PROXY_STATUS_URL/proxy/status?probe=1"
mysql -h 127.0.0.1 -P 3307 -u <user> -p -e 'SELECT 1'
```

From a workstation, open the tunnel first (`ssh -N -L 3307:127.0.0.1:3307 <proxy-host>`),
as in the [proxy runbook](./proxy.md). The smoke script automates the same path
with `--proxy-status-url`, `--proxy-status-token`, `--mysql-host`,
`--mysql-port` and `--mysql-user` (password in `MYSQL_PWD`, never an argument).

- **Owner:** Platform (with Tester)
- **Evidence:** `upstream.reachable: true` and a `SELECT 1` answer of 1.
- **Blocks:** G3 (proxy check), H step 3.4.

### F3. Add the automated delta check

The cutover runbook still reconciles a post-snapshot delta by hand (step 2.10);
no script exists. Keep the manual reconciliation for the first cutover with
the product owner's acceptance, and open a follow-up ticket for the automated
check.

- **Owner:** Platform (release)
- **Evidence:** the manual reconciliation record for the first cutover and the
  follow-up ticket link.
- **Blocks:** H step 2.10 (manual path only).

## Phase G - Drills

### G1. Run the managed PITR restore drill and record RTO/RPO

Follow the RTO measurement in the [SLO runbook](./slo.md): restore the newest
PITR point into a fresh instance, run the migration check, start the API and
wait for `/ready` 200, then record start and end timestamps, database size and
operator.

```sh
cd apps/worker
bun run migrate
```

Also verify the logical snapshot path on staging with the pre-flight:

```sh
bun scripts/cutover/preflight.mjs \
  --database-url "$DATABASE_URL" \
  --snapshot-dir '.scratch/cutover-preflight' \
  --workspace-slug <workspace-slug> \
  --record-baseline '.scratch/cutover-preflight/fingerprint.json' \
  --verify-restore \
  --expect none
```

- **Owner:** Platform (release)
- **Evidence:** a dated drill record with the measured RTO and RPO (age of the
  newest restorable point). Targets: RTO <= 4 h, RPO <= 24 h.
- **Blocks:** H preconditions; the Wave 8 production drill PENDING (M2).

### G2. Run pre-flight on staging

Record the baseline once, then reconcile against it:

```sh
bun scripts/cutover/preflight.mjs \
  --database-url "$DATABASE_URL" \
  --snapshot-dir '.scratch/cutover-preflight' \
  --workspace-slug <workspace-slug> \
  --record-baseline '.scratch/cutover-preflight/fingerprint.json' \
  --base-url "$OSTIA_API_URL" \
  --workspace-host "$WORKSPACE_HOST" \
  --session-cookie "$COOKIE" \
  --expect none \
  --json

bun scripts/cutover/preflight.mjs \
  --database-url "$DATABASE_URL" \
  --snapshot-dir '.scratch/cutover-preflight' \
  --workspace-slug <workspace-slug> \
  --baseline '.scratch/cutover-preflight/fingerprint.json' \
  --base-url "$OSTIA_API_URL" \
  --workspace-host "$WORKSPACE_HOST" \
  --session-cookie "$COOKIE" \
  --expect none \
  --json
```

The four checks are `backup-snapshot`, `counts-checksum`, `client-readiness` and
`scheduler-writer`. `--strict` turns a PENDING into a failure once the
environment is fully provisioned.

- **Owner:** Platform (release)
- **Evidence:** both JSON outputs in `.scratch/bringup/`, with the four checks
  and the verdict; PENDING only where the owner is named.
- **Blocks:** H step 1.

### G3. Run smoke on staging with fixtures

The full cutover form (from the [cutover runbook](./cutover.md)) needs real
values for every flag; a missing input reports PENDING rather than a fake pass:

```sh
bun scripts/cutover/smoke.mjs \
  --base-url "$OSTIA_API_URL" --tenant-host "$WORKSPACE_HOST" --session-cookie "$COOKIE" \
  --provider <provider> --capability <capability> --account <account> \
  --gateway-key <gateway-key> --operation <operation> --denied-operation <other-operation> \
  --mcp-grant <grant-id> --bridge-token "$CONTROL_MCP_BRIDGE_TOKEN" \
  --proxy-status-url "$PROXY_STATUS_URL" --proxy-status-token "$PROXY_STATUS_TOKEN" \
  --database-url "$DATABASE_URL"
```

Locally, the login step has a fixture mode against an API started with
`OSTIA_AUTH_FIXTURE=1`:

```sh
bun scripts/cutover/smoke.mjs \
  --base-url http://127.0.0.1:<port> \
  --fixture-auth --apex-host ostia.test --tenant-host alpha.ostia.test
```

The one Flow Run is opt-in (`--allow-flow-run`); the gateway call is read-only
and must also refuse `--denied-operation`.

- **Owner:** Platform (release) with Tester
- **Evidence:** the nine ordered lines with no FAIL; every PENDING has an owner
  and the product owner's acceptance.
- **Blocks:** H step 4.

### G4. Rehearse Wave 7 on staging

Execute the ten staging steps in [the rehearsal runbook](../migration/wave7/03-rehearsal.md#staging-rehearsal-pending):
freeze the Hub collector, export, import twice, reconcile, triage review and
quarantine, verify key transfer, restore drill, revoke, hand off the scheduler,
record. The exact export and import commands:

```sh
cd apps/worker
OSTIA_EXPORT_KEY=... bun run export -- \
  --d1 '/path/to/control-state.sqlite' \
  --local-dir '/path/to/control-data' \
  --out '/path/to/secret-managed/export' \
  --owner <workspace-slug> --ttl 24h

cd 'db/import'
OSTIA_EXPORT_KEY=... OSTIA_KMS_KEYS=... OSTIA_KMS_ACTIVE_KEY=... \
OSTIA_IMPORT_HUB_STATE_KEY=... OSTIA_IMPORT_HUB_MASTER_KEY=... \
bun run import -- --export-dir '/path/to/export' --workspace <workspace-slug> \
  --database-url "$DATABASE_URL"
```

The local rehearsal stays reproducible with `bun run rehearse:wave7`.

- **Owner:** Platform (API/data) with Platform (release)
- **Evidence:** both import runs (`completed`, then `already-completed` with zero
  count changes), zero reconciliation drift, the key-transfer audit and the
  measured restore RTO, attached to the PR description.
- **Blocks:** H step 2; M7.

### G5. Provision observability and run the synthetic smoke

Follow the seven provisioning steps in the [observability runbook](./observability.md):
one Grafana/Prometheus/Alertmanager per environment, API and proxy scrapes,
Loki, the blackbox and PostgreSQL monitoring role, real Alertmanager receivers
and both dashboards. Then:

```sh
bun run check:observability
bun scripts/observability/synthetic-smoke.mjs \
  --base-url "$OSTIA_API_URL" --apex-host "$BASE_DOMAIN" --tenant-host "$WORKSPACE_HOST" \
  --session-cookie "$COOKIE" --database-url "$DATABASE_URL"
```

The queue/backup exporter is optional in this drill: it supplies
`ostia_job_*`, `ostia_quota_collector_*` and `ostia_backup_*` (the backup
timestamp through the textfile collector) for the alert rules marked
PENDING(queue-exporter) or PENDING(backup-evidence) in the
[observability runbook](./observability.md). Deploy it when those rules must be
live; without it, keep them PENDING with their owner named.

- **Owner:** Platform (release)
- **Evidence:** the dashboards imported (screenshot), the alert routes without
  placeholder webhooks, and the synthetic smoke output.
- **Blocks:** H (on-call), I8.

### G6. Measure at production scale

The Wave 7 fixture is 6.8 KB; record the staging snapshot, import and restore
durations from G4 and update the [rehearsal report](../migration/wave7/rehearsal-report.md)
(or a linked staging note) with them.

- **Owner:** Platform (release)
- **Evidence:** a staging durations table next to the local one.
- **Blocks:** I8; H (confidence in the window length).

## Phase H - Cutover day

Cutover day follows the [cutover runbook](./cutover.md) exactly; this phase
only gathers what must exist before the first step and what closes it. One
person may hold several roles, but every decision has a named owner.

### H1. Complete the cutover record and copy the ledger

Fill the cutover record fields (window, release SHA, manifest digest, snapshot
plan, contacts, go/no-go, rollback owners) in a private note, and copy the
ledger template out of the repository:

```sh
cp 'docs/migration/wave9/key-ledger-template.md' '<private>/cutover-ledger.md'
```

- **Owner:** Platform (release) as cutover lead
- **Evidence:** a complete private record and the ledger link.
- **Blocks:** H2-H6.

### H2. Pass the preconditions and go/no-go

Confirm the runbook preconditions: the Wave 7 rehearsal reviewed, the staging
rehearsal passed or its unmeasured items accepted by the product owner, fresh
staging evidence for the candidate SHA, secret-store access for the window,
Hub host/database and admin access, a measured restore drill, a complete
ledger, an available tester, a private channel and the operator tools.

```sh
gh auth status
bun --version
psql --version
mysql --version
curl --version
```

- **Owner:** Product owner + Platform (release)
- **Evidence:** the precondition checklist and the signed go/no-go in the
  private record.
- **Blocks:** H3.

### H3. Execute runbook steps 1-3 (boot, import, keys, scheduler handoff)

Follow [cutover step 1](./cutover.md#step-1---boot-production-and-the-personal-workspace-scheduler-unowned),
step 2 and step 3, keeping the write points. Key commands:

```sh
gh workflow run deploy.yml --repo The-Resonance-Team/ostia \
  -f environment=production -f release-sha=<candidate-sha> \
  -f staging-run-id=<successful-staging-deploy-run>

bun scripts/deploy/smoke.mjs --base-url "$OSTIA_API_URL" --sha <candidate-sha>

curl -sS "https://$WORKSPACE_HOST/workspace/current" -b "$COOKIE"

curl -sS "$OSTIA_API_URL/workspace/principal" -H "authorization: Bearer $OSTIA_KEY"

psql "$DATABASE_URL" -c "SELECT pg_try_advisory_lock(hashtext('ostia:collector:writer')) AS acquired;"
```

The import and key-transfer commands are the G4 ones; the scheduler lock probe
is F1. Remember the single-writer order: stop the old writer, confirm it
stopped, start the new one.

- **Owner:** Platform (release) as cutover lead; Platform (API/data) as data owner
- **Evidence:** checkpoints 1-3 ticked, the ledger rows updated and the recorded
  write points.
- **Blocks:** H4.

### H4. Execute runbook step 4 (smoke in order)

Run the nine checks in order with the G3 command. A FAIL stops the run and the
rest are SKIPPED; a PENDING is accepted only with an owner and the product
owner's acceptance.

- **Owner:** Platform (release) + Tester
- **Evidence:** checkpoint 4 ticked and the smoke output attached to the
  private record.
- **Blocks:** H5.

### H5. Execute runbook step 5 (sign-off, revoke, close the ledger)

The tester signs off the subdomain and the clients; then revoke every old Hub
gateway key, MCP authorization and native Provider token at its issuer, and
close each ledger row as `revoked`, `retired` or `not-applicable`, or keep it
`blocked` with an owner and a follow-up ticket. A revoked key is never
restored.

- **Owner:** Product owner + Maintainer + Tester
- **Evidence:** tester sign-off, per-row revocation evidence naming the issuer
  and time, and the closed ledger. The per-issuer split is in the
  [access-key migration guide](../migration/access-keys.md).
- **Blocks:** H checkpoint 5; I1.

### H6. Keep rollback ready and the window stable

Record the write points reached (W0-W7) and the rollback owners. Always in this
order: stop the Ostia scheduler, confirm the lock is released, then re-enable
the Hub collector; never run both. Monitor the admin path, collector
freshness, the job queue, backup age and proxy status for the stabilization
window.

- **Owner:** Platform (release) as cutover lead
- **Evidence:** the decision-table entries in the record, no double-writer
  observation, and alert silence during the window.
- **Blocks:** I1.

## Phase I - After

### I1. Run post-cutover verification and generate the handoff report

```sh
bun scripts/cutover/post-cutover.mjs \
  --ledger '<ledger>' \
  --database-url "$DATABASE_URL" \
  --workspace-slug <workspace-slug> \
  --report-out '<report>'
```

It re-runs the writer probe with `--expect one`, checks collector freshness
and the ledger evidence, and writes the handoff skeleton. Generate it to a
private path first; a redacted copy goes to
`docs/migration/wave9/cutover-report.md` from the
[template](../migration/wave9/cutover-report-template.md).

- **Owner:** Platform (release)
- **Evidence:** the four check lines (`scheduler-writer`, `collector-running`,
  `key-ledger`, `handoff-report`) and the generated report.
- **Blocks:** I2.

### I2. Sign off the Wave 9 gate (#18)

```sh
gh issue view 18 --repo The-Resonance-Team/ostia
```

Close the gate only when the tester signed off, exactly one scheduler writer is
proven by the live probe, old credentials are revoked with evidence, and the
final snapshot is still restorable. Post the handoff report link as the
evidence comment.

- **Owner:** Product owner
- **Evidence:** the issue comment with the report link and the close event.
- **Blocks:** Wave 10.

**Follow-ups.** These are not cutover blockers, but each is PENDING somewhere
in the map or the repository and needs an owner. Resolve them in their own PRs.

### I3. #42 - orphan token on ambiguous upstream timeout, rotate/revoke race

```sh
gh issue view 42 --repo The-Resonance-Team/ostia
```

- **Owner:** Platform (API/data)
- **Evidence:** the closing PR with the timeout and concurrency tests.
- **Blocks:** beta reliability; not the cutover.

### I4. #43 - contract suite imports a module that no longer exists

```sh
gh issue view 43 --repo The-Resonance-Team/ostia
```

- **Owner:** Platform (API/data)
- **Evidence:** `cd apps/api && bun run test:contract` green on main, no
  silent skips.
- **Blocks:** CI trust; not the cutover.

### I5. #64 - local integration failures on a non-superuser PostgreSQL

```sh
gh issue view 64 --repo The-Resonance-Team/ostia
```

- **Owner:** Platform (API/data)
- **Evidence:** the investigation note and a passing or explicitly skipped
  integration suite.
- **Blocks:** local confidence in the migration and audit suites.

### I6. License gap G0 - Ostia LICENSE and NOTICE

The Wave 0.4 inventory records G0: Ostia has no LICENSE or aggregated NOTICE,
while 10 dependency entries are Apache-2.0 and need notice aggregation
([inventory](../migration/wave0/04-fixtures-policy-licenses.md)). The root
`NOTICE` file exists but is not generated from the dependency inventory.
Decide the license, add the LICENSE and wire the notice pipeline.

- **Owner:** Product owner
- **Evidence:** the LICENSE/NOTICE files and the inventory row updated.
- **Blocks:** public release hygiene (the repository is public through Wave 10).

### I7. ADR 0007 redaction

ADR 0007 still contains host and deployment details that the public-repository
rule requires redacting to placeholders like `<proxy-host>` (the same treatment
the Hub Control docs received). Rewrite it with placeholders and no
operational addresses.

- **Owner:** Product owner (with Maintainer)
- **Evidence:** a PR diff replacing each real detail with a placeholder.
- **Blocks:** public documentation hygiene; no runtime step.

### I8. Confirm SLO and cost targets

After G6 and G5, re-confirm the draft SLOs (99.5% admin-path availability,
RPO <= 24 h, RTO <= 4 h) and the beta cost estimate against the measured
numbers, and update [the SLO runbook](./slo.md) only with measurements.

- **Owner:** Product owner + Platform (release)
- **Evidence:** the updated targets or a decision comment with the numbers.
- **Blocks:** Wave 10 planning; M9.

### I9. Decide beta admission and abuse limits

Decide invite-only or self-signup for the beta, and review the abuse limits
(versioned constants in `apps/api/src/platform/abuse/abuse-policy.ts`, changed
only by release, [abuse limits](../operations/abuse-limits.md)).

- **Owner:** Product owner
- **Evidence:** the decision recorded and, if limits change, a policy revision.
- **Blocks:** beta opening; Wave 10; M8.

### I10. Oracle Cloud scope of the 8 drift paths

Resolve the scope of the eight Wave 0.1 drift paths against the Oracle Cloud
tenancy and update the provenance mapping if a path moves.

- **Owner:** Platform (API/data)
- **Evidence:** the mapping update and its check.
- **Blocks:** release completeness; M10.

### I11. Where the Control state D1 migrations live through Wave 7

Record where the Control state's D1 migrations live for the migration period
(an open question in the map).

- **Owner:** Platform (API/data)
- **Evidence:** a note in the map or an ADR.
- **Blocks:** release completeness; M11.

### I12. Ownership of MCP remote OAuth and the TCP proxy

Assign a durable owner for the MCP remote OAuth surface and the TCP proxy.

- **Owner:** Product owner
- **Evidence:** a CODEOWNERS entry or an ownership note.
- **Blocks:** long-term operations; M12.

### I13. Location of the access-flows policy runtime

Decide where the access-flows policy runtime lives in this repository and
record it in the architecture notes.

- **Owner:** Platform (API/data)
- **Evidence:** an ADR or architecture note.
- **Blocks:** policy maintenance; M13.

### I14. Oracle Cloud infrastructure edits before pinning the release SHA

The shared Hub checkout can carry uncommitted Oracle Cloud infrastructure
edits. Commit or park them before pinning a release SHA so the release is
reproducible from a clean checkout.

- **Owner:** Platform + Maintainer
- **Evidence:** a clean Hub checkout at the pinned SHA.
- **Blocks:** release SHA pinning; M14.

### I15. OCI tenancy decision

Decide whether Ostia keeps using Hub's MySQL/Vault/ONS/tunnel or separates its
tenancy, and record it as an ADR.

- **Owner:** Platform + Maintainer
- **Evidence:** the ADR.
- **Blocks:** production data plane; M15.

### I16. Redirect handling at the Hub baseline

Many Hub adapters follow redirects instead of setting `redirect: error`. Fix
them when porting and cover each with a test.

- **Owner:** Platform (API/data)
- **Evidence:** the ported adapter tests.
- **Blocks:** Provider correctness; M16.

## Open questions

These are decisions the documents leave open; none is a hidden PENDING.

- Which identity provider, and whether the beta uses invite-only or
  self-signup (A4, I9).
- How `KMS_KEY_ID` (the environment manifest) maps to `OSTIA_KMS_KEYS` /
  `OSTIA_KMS_ACTIVE_KEY` (the API keyring) - settle it in D3.
- Where the scheduler writer lock lives (worker process or API sampler) and who
  owns it at the handoff (F1; Wave 7 report).
- Whether deferred `default` Account reviews resolve by reconnect after the
  cutover or stay queued (H5; Wave 7 report).
- Whether the tester's MySQL client can move to the Ostia proxy without
  dropping its in-flight connections (F2; cutover runbook).
- A CLI or admin action that rotates every Credential row (D4).

## Verification of this checklist

Before the PR:

```sh
bun run format:check
```

`bun run check` is not needed for a docs-only change; run it when a code
change accompanies the checklist.

The links above are repository paths; a moved runbook must update this file in
the same PR.
