# Staging environment runbook

Status: **pipeline guarded; free-compatible hosting and adapter not ready**.
[ADR 0023](../adr/0023-free-only-hosting.md) replaces the paid container plan.
This work must not upgrade Cloudflare or Vercel, start a trial, confirm a
payment or create a usage-billed resource. PostgreSQL remains required
(ADR 0020), with Singapore preferred where the free products support it
(ADR 0021). The workflow reports pending evidence, not a pretend deployment.

## Current activation blockers

Account observations were checked in the signed-in browser on **2026-12-31**.
They are a dated record, not a live account monitor. No subscription, payment,
credential, project or hosting resource was changed during that check.

| Area                     | Observation or code constraint                                                                                                                                                                                      | What must happen before activation                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare runtime       | The account is Free. [Containers require Workers Paid](https://developers.cloudflare.com/containers/pricing/), starting with the Workers subscription plus usage.                                                   | Do not activate Containers under this decision. Implement and verify a free-compatible runtime, or obtain a separate explicit cost decision first.                |
| Vercel                   | The Hobby dashboard reports deployments paused until 2027-01-15 after fair-use excess.                                                                                                                              | Recheck the account after the pause; do not upgrade or assume that the date alone restores deploy access.                                                         |
| API compatibility        | The API uses `Bun.SQL` in `apps/api/src/platform/database.ts`. The fetched [Vercel Bun runtime docs](https://vercel.com/docs/functions/runtimes/bun) do not establish support for the repository's `bun@1.5.0` pin. | Verify the actual build/runtime combination before choosing an adapter. Do not silently downgrade the workspace or label Node compatibility as Bun compatibility. |
| PostgreSQL               | No hosted staging database or verified free plan is available to this work. The optional database sign-in handoff is still pending.                                                                                 | Complete authorized sign-in and verify the free plan, credentials, connection limits and backup/restore limits. No trial or paid database is allowed.             |
| Identity                 | `PlatformModule` defaults to `UnavailableIdentityProvider`; only the test fixture implements sign-in.                                                                                                               | Implement and verify the real identity provider. Adding an OAuth client id alone cannot complete this item.                                                       |
| Worker                   | `apps/worker/src/index.ts` throws `No worker job is implemented yet`. The API has collector and job primitives, not a complete standalone worker.                                                                   | Implement the required worker handlers and verify their runtime. Do not deploy the placeholder or treat the working migration CLI as a business worker.           |
| TCP proxy                | The private, long-lived listener in [the proxy runbook](./proxy.md) has no verified free hosting path.                                                                                                              | Verify private routing and listener support without assuming the old shared container network exists.                                                             |
| Adapter and hosted smoke | No free-compatible bundle adapter, staging API origin or hosted smoke exists.                                                                                                                                       | Complete the checks above, add a real adapter and verify the same release SHA through the hosted smoke.                                                           |

These blockers do not authorize a D1 migration or a database on ephemeral
container disk. The existing transaction and RLS contracts stay in place.
For any future Vercel adapter, note that the [NestJS deployment docs](https://vercel.com/docs/frameworks/backend/nestjs)
warn that the first deployment of a new project is production even without
`--prod`. Do not create such a deployment as an alleged staging-only test.

## What is wired

| Piece                 | Where                                                              | Behavior                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy workflow       | `.github/workflows/deploy.yml`                                     | A new `vX.Y.Z-rc.N` tag selects staging; `vX.Y.Z` selects production with matching successful RC evidence and environment approval. Main pushes and artifact builds do not deploy. |
| Tagged candidate      | `scripts/deploy/tag.mjs`, `candidate.mjs`                          | Bind a new tag to its exact merged commit, require successful main checks and release, and select matching RC staging evidence for production.                                     |
| Environments          | GitHub repository settings                                         | `staging` and `production` each own their variables and secrets. Production should require reviewers; staging should not share its credentials.                                    |
| Environment manifest  | `infra/environments/environments.json`                             | Required variable names, URL keys and the only keys allowed to share a value. Checked by `scripts/ci/check-environments.mjs` in CI and in the deploy job.                          |
| Example configuration | `infra/environments/staging.env.example`, `production.env.example` | Fake values only, all hosts under `.invalid`.                                                                                                                                      |
| Migration job         | `apps/worker/src/migrate-cli.ts`                                   | Runs `bun run migrate` with `DATABASE_URL` before the deploy step. Advisory-locked, transactional, checksum-verified.                                                              |
| Hosting policy        | `scripts/deploy/hosting-policy.mjs`                                | A checked-in block prevents activation of the evaluated paid container runtime under the free-only decision. It has no environment-variable bypass.                                |
| Smoke                 | `scripts/deploy/smoke.mjs`                                         | Calls `/health`, `/ready` and `/version` and checks the deployed SHA.                                                                                                              |
| Staging evidence      | `scripts/deploy/record-staging.mjs`                                | Schema 2 records the RC tag, SHA, source digest, deployed flag and smoke result. Production reads the matching run's artifact.                                                     |
| Production guard      | `scripts/deploy/guard.mjs`                                         | Refuses production without a stable tag push, the same version's RC tag, a matching SHA/source digest and successful staging deployment/smoke within 168 hours.                    |
| Deploy adapter        | `infra/<environment>/deploy.sh`                                    | Not committed yet. `scripts/deploy/deploy.mjs` refuses to run without it.                                                                                                          |

## Readiness before migrations

`scripts/deploy/readiness.mjs` checks that `RELEASE_TAG` matches the environment,
`RELEASE_SHA` is a full commit, the database is configured, the API origin is
HTTPS, the adapter is nonempty, and the checked-in hosting policy permits it.
There is no deployment toggle. The summary lists prerequisite names only.
A blocked tag run fails before migration or provider deployment and records
false staging evidence when its manifest is available. Production also needs
the promotion guard. A tag is an explicit deployment request, not a reason to
report incomplete readiness as success.

`CLOUDFLARE_CONTAINERS_PAID_APPROVAL` names the current hosting block; it is
not an approval variable. A similarly named environment variable has no effect.
Even a fully configured tagged target remains blocked while this block exists.
The `configured` field of the readiness function describes the ordinary
prerequisites, not permission to deploy. The workflow exposes only `enabled`.

`scripts/deploy/deploy.mjs` repeats the same readiness checks before running an
adapter. It requires a matching `--tag`, environment and full SHA, then verifies
the local and remote tag against the checked-out commit merged into main.
Both entry points receive the same secret-free workflow inputs; the database
value is provided only to the migration step.

Verify configuration with the local CLI regression tests; do not create a
live tag just to test refusal. The hosting block still applies when all
ordinary inputs are present. This is not hosted availability. Remaining setup is in
[the staging bring-up checklist](./staging-bringup.md).

## One-time GitHub setup

Create both environments under **Settings → Environments**:

1. `staging`: allow release-candidate **tags**, for example `v*-rc.*`.
2. `production`: require reviewers and allow stable release **tags**, for
   example `v*`. The CLI enforces the exact stable syntax; an RC tag cannot
   select the production environment.

A branch-only `main` restriction does not authorize a tag deployment. Configure
the environment's selected tag patterns explicitly. Protect `v*` tags against
updates and deletion, with only authorized release operators able to create
them. These repository settings are maintainer-owned and were not changed by
this implementation.

The 2026-12-31 repository check found only `staging`, without deployment
protection rules; `production` does not exist yet. The candidate job reads
the production environment and requires at least one configured User or Team
reviewer before it can select that environment. Missing, unreadable or
unprotected approval settings fail closed instead of allowing Actions to
create an unprotected production environment. This read does not change
repository settings.

The candidate job's workflow token (`contents: read` and `actions: read`)
cannot read `GET /repos/{repository}/environments/production`: no scope in
the workflow `permissions:` block grants Environments read. Maintainer-owned
follow-up before any stable promotion: create a dedicated, least-privilege
credential scoped only to this repository with Environments read (a
fine-grained PAT with that repository permission set to read-only), store it as
the repository secret `CANDIDATE_ENVIRONMENT_TOKEN`, and wire that one
secret into the candidate step in `.github/workflows/deploy.yml` as
`CANDIDATE_ENVIRONMENT_TOKEN: ${{ secrets.CANDIDATE_ENVIRONMENT_TOKEN }}`
(alongside the existing workflow-token `GH_TOKEN`, which still covers the
Actions lookups). Until that workflow line and secret exist, every stable
candidate fails closed with an error naming `CANDIDATE_ENVIRONMENT_TOKEN`;
RC/staging selection is unaffected. Verify the real credential can read
the production environment and its required reviewers before relying on a
stable tag: the simulated `gh` fixture in `candidate-fixture.mjs` supplies
a fake dedicated token and cannot prove hosted token scopes.

Then add the values. The names are identical in both environments; the
values must not be, except the keys the manifest marks shared
(`OSTIA_LOG_FORMAT`).

| Kind     | Name               | Staging                  | Production                  |
| -------- | ------------------ | ------------------------ | --------------------------- |
| Variable | `OSTIA_API_URL`    | staging API origin       | production API origin       |
| Variable | `OSTIA_WEB_URL`    | staging web origin       | production web origin       |
| Variable | `IMAGE_REPOSITORY` | staging image repository | production image repository |
| Variable | `OSTIA_LOG_FORMAT` | `json` (shared)          | `json`                      |
| Secret   | `DATABASE_URL`     | staging PostgreSQL       | production PostgreSQL       |
| Secret   | `KMS_KEY_ID`       | staging key              | production key              |
| Secret   | `OAUTH_CLIENT_ID`  | staging OAuth client     | production OAuth client     |

Hosting-specific values are added only after a free-compatible runtime and
adapter have been verified under ADR 0023. Do not create provider tokens or
resources for the superseded Fly.io plan.
Never copy a production credential into staging or the other way around.

## Deploy

[ADR 0024](../adr/0024-tag-based-deployment.md) defines the tag contract:

| New tag       | Target     | Required evidence                                                                                                |
| ------------- | ---------- | ---------------------------------------------------------------------------------------------------------------- |
| `v1.2.3-rc.1` | staging    | Completed successful main-branch CI, security, CodeQL and release runs for the exact tagged commit.              |
| `v1.2.3`      | production | The same checks, a successful `v1.2.3-rc.N` staging run on the same commit, and production environment approval. |

Tag only a commit merged into `main`. Numeric version components have no
leading zeros; RC numbers start at 1. Branch pushes, tag deletion/replacement,
malformed tags and manual dispatches cannot select a deployment. The remote
tag is checked again after waiting for environment approval. The candidate
retains the original ref object ID across the fresh approval checkout; a new
annotated tag on the same commit is still a replacement and is refused.

After the hosting prerequisites are resolved and deployment is authorized:

```sh
git tag -a v1.2.3-rc.1 <verified-main-sha> -m 'Staging candidate 1.2.3-rc.1'
git push origin refs/tags/v1.2.3-rc.1
# Wait for real staging deployment and smoke, then promote the SAME commit:
git tag -a v1.2.3 <verified-main-sha> -m 'Release 1.2.3'
git push origin refs/tags/v1.2.3
```

These are future operator commands, not actions performed by this change.
If checks or release artifacts are still pending when a tag is pushed, the
candidate check fails closed. Once they pass, rerun that workflow; do not move
the tag. The candidate lookup is bounded to 100 recent successful deploy runs
for that commit. Missing, expired or unreadable evidence never authorizes
production. Release lookup is separately bounded to 100 recent successful
main-branch release runs. A `workflow_run` run's metadata may name a newer
main tip than the commit it built, so eligibility uses the downloaded
manifest and provenance, not that run's metadata SHA. The artifact must bind
the exact commit, repository, manifest digest and successful run/attempt.
After approval, download that release artifact again and compare its source
digest to the regenerated manifest before migrations.

Production automatically selects the matching RC run, re-downloads its
`staging-evidence` artifact, and checks schema 2, the tag version, commit,
source digest, `deployed=true`, `smoke.ok=true` and freshness (168 hours).
Schema 1 artifacts from the former pipeline cannot authorize promotion.
The access-flows policy gate and migration ordering remain in place.
Deploys are serialized per environment with `cancel-in-progress: false`.
A blocked RC's false evidence cannot authorize production. Tags never remove
the independent hosting cost block.

## Activation checklist (currently blocked by ADR 0023)

1. Resolve the compatibility and account blockers above without a paid
   upgrade, trial or billable resource. Any change to the spending policy
   requires a separate explicit maintainer decision first.
2. Verify the real identity implementation, worker and private TCP path;
   do not confuse their fixtures or primitives with complete runtimes.
3. Add an idempotent provider adapter at `infra/<environment>/deploy.sh` for
   the verified target. It receives `OSTIA_ENVIRONMENT`, `RELEASE_TAG` and `RELEASE_SHA`.
   Cover successful and failed provider calls with simulated CLIs before any
   authorized live test. The current refusal tests do not cover a successful
   provider deployment.
4. Remove the checked-in hosting block only in the reviewed implementation
   of the verified free runtime. Keep staging resources separate from
   production and provide the environment values without committing secrets.
5. Only after those steps and successful checks for the exact commit, push an
   RC tag and retain the hosted `smoke.ok` and staging artifact.
6. Production remains outside this work. A later production promotion still
   requires the existing approval and same-candidate staging evidence.

## Smoke

```sh
OSTIA_ENVIRONMENT=staging bun scripts/deploy/smoke.mjs --base-url https://api.staging.example.invalid --sha <commit>
```

The deploy job sets `OSTIA_ENVIRONMENT`. With that variable set, smoke requires
both `/ready` and `/version` to report the target environment and the PostgreSQL
`state` check to return `ok`. A skipped database check fails the deployment smoke.

Expected endpoints:

- `GET /health` → `200 {"status":"ok"}`
- `GET /ready` → `200` with `state` (PostgreSQL), the `proxy` check when
  configured and the `telemetry` check; `503` when a required check is down.
- `GET /version` → manifest version, the deployed SHA and the environment.

The web runtime serves the same shape at `/api/health` and `/api/version`.

## Rollback

1. Create a new RC version on the known-good main commit and obtain fresh
   staging evidence, then create that version's stable tag on the same commit.
   Never move or reuse release tags. Before tagging, confirm that commit
   still has eligible release evidence: a successful main `release.yml` run
   among the 100 most recent successful release runs with an unexpired
   `release-candidate-<run-id>` artifact (retained for 14 days). Rerunning
   the deploy workflow cannot recreate that artifact. If the artifact has
   expired but the original main `release.yml` run is still within that
   100-run bound, rerun that original run first and wait for its new
   successful attempt and fresh artifact; only then push the rollback RC
   tag. A `workflow_dispatch` of `release.yml` on current `main` builds the
   current tip, not an older known-good SHA, so it is not a substitute. If
   the run is outside the 100-run bound (or rerunning it is unavailable),
   there is no tag-only rebuild path: land a reviewed forward-fix commit on
   current `main` restoring the known-good behaviour, let it obtain fresh
   main/release evidence, and tag that commit instead. The target commit
   must contain this tag workflow; older incompatible commits need a
   reviewed forward-fix. There is no arbitrary-SHA dispatch or emergency
   guard bypass.
2. Database: the migration procedure is expand/contract. Never run a
   destructive down-migration during an incident; roll the app back when the
   schema is backward compatible, otherwise forward-fix. The migration runner
   records applied files in `schema_migrations`.
3. If staging resources were created for a failed attempt, remove them after
   the rollback and note it on the PR or issue.
4. Production rollback needs the release evidence from the failed deploy: the
   previous SHA, the image digest and the migration state.

## Local verification

```sh
bun scripts/ci/check-environments.mjs
bun test scripts/deploy scripts/ci/check-deploy-guard.test.mjs
bun run check
bun run test
bun run build
```

The policy tests exercise the CLIs from a temporary configured target with
simulated provider executables and confirm that no provider is invoked.
The API integration suite also runs the smoke CLI against the real API and
disposable PostgreSQL, including wrong-SHA, wrong-environment and missing-DB
refusals. None of these tests creates hosted staging evidence. Run local
PostgreSQL through Docker and remove only that test's resources afterwards.
