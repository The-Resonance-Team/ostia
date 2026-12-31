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

| Piece                 | Where                                                              | Behavior                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy workflow       | `.github/workflows/deploy.yml`                                     | Staging deploys automatically after a successful `release` run on main, from the same commit. Production is a manual dispatch with the candidate SHA and the staging run that verified it, and is refused by the guard otherwise. |
| Environments          | GitHub repository settings                                         | `staging` and `production` each own their variables and secrets. Production should require reviewers; staging should not share its credentials.                                                                                   |
| Environment manifest  | `infra/environments/environments.json`                             | Required variable names, URL keys and the only keys allowed to share a value. Checked by `scripts/ci/check-environments.mjs` in CI and in the deploy job.                                                                         |
| Example configuration | `infra/environments/staging.env.example`, `production.env.example` | Fake values only, all hosts under `.invalid`.                                                                                                                                                                                     |
| Migration job         | `apps/worker/src/migrate-cli.ts`                                   | Runs `bun run migrate` with `DATABASE_URL` before the deploy step. Advisory-locked, transactional, checksum-verified.                                                                                                             |
| Hosting policy        | `scripts/deploy/hosting-policy.mjs`                                | A checked-in block prevents activation of the evaluated paid container runtime under the free-only decision. It has no environment-variable bypass.                                                                               |
| Smoke                 | `scripts/deploy/smoke.mjs`                                         | Calls `/health`, `/ready` and `/version` and checks the deployed SHA.                                                                                                                                                             |
| Staging evidence      | `scripts/deploy/record-staging.mjs`                                | Records the SHA, source digest, deployed flag and smoke result as the `staging-evidence` artifact. Production reads it.                                                                                                           |
| Production guard      | `scripts/deploy/guard.mjs`                                         | Refuses production unless staging deployed and smoked the same SHA and source digest within 168 hours, on a manual dispatch.                                                                                                      |
| Deploy adapter        | `infra/<environment>/deploy.sh`                                    | Not committed yet. `scripts/deploy/deploy.mjs` refuses to run without it.                                                                                                                                                         |

## Readiness before migrations

`scripts/deploy/readiness.mjs` checks the deployment flag, presence of `DATABASE_URL`,
an HTTPS `OSTIA_API_URL` origin, a nonempty adapter file at
`infra/<environment>/deploy.sh` and the checked-in hosting policy. The summary
lists missing names only. A disabled staging run records pending evidence and skips
migration, deploy and smoke, even if a database is already configured. An enabled
but incomplete target fails before migration. Production must also pass the existing
promotion guard and cannot proceed with deployment disabled.

`CLOUDFLARE_CONTAINERS_PAID_APPROVAL` names the current hosting block; it is
not an approval variable. A similarly named environment variable has no effect.
Even a fully configured target remains disabled while this block exists.
The `configured` field of the readiness function describes the ordinary
prerequisites, not permission to deploy. The workflow exposes only `enabled`.

`scripts/deploy/deploy.mjs` repeats the same readiness checks before running an
adapter. It accepts only `staging` or `production` and a full 40-character
lowercase hexadecimal SHA. Both entry points receive the same secret-free
workflow inputs; the database value is provided only to the migration step.

To verify configuration, dispatch staging with deployment disabled. It must
still report the hosting block even when all ordinary inputs are present.
This checks refusal and workflow inputs, not hosted availability. Remaining setup is in
[the staging bring-up checklist](./staging-bringup.md).

## One-time GitHub setup

Create both environments under **Settings → Environments**:

1. `staging`: no required reviewers, deployment branches limited to `main`.
2. `production`: required reviewers and the same branch limit.

Then add the values. The names are identical in both environments; the
values must not be, except the keys the manifest marks shared
(`OSTIA_LOG_FORMAT`).

| Kind     | Name                   | Staging                  | Production                  |
| -------- | ---------------------- | ------------------------ | --------------------------- |
| Variable | `OSTIA_DEPLOY_ENABLED` | `false` while blocked    | `false`                     |
| Variable | `OSTIA_API_URL`        | staging API origin       | production API origin       |
| Variable | `OSTIA_WEB_URL`        | staging web origin       | production web origin       |
| Variable | `IMAGE_REPOSITORY`     | staging image repository | production image repository |
| Variable | `OSTIA_LOG_FORMAT`     | `json` (shared)          | `json`                      |
| Secret   | `DATABASE_URL`         | staging PostgreSQL       | production PostgreSQL       |
| Secret   | `KMS_KEY_ID`           | staging key              | production key              |
| Secret   | `OAUTH_CLIENT_ID`      | staging OAuth client     | production OAuth client     |

Hosting-specific values are added only after a free-compatible runtime and
adapter have been verified under ADR 0023. Do not create provider tokens or
resources for the superseded Fly.io plan.
Never copy a production credential into staging or the other way around.

## Deploy

Staging runs automatically: `ci` → `release` on main → `deploy` for
`staging` with the release SHA. It writes the `staging-evidence` artifact
even when nothing deployed, so the artifact states the truth.

Production is a manual dispatch of the same candidate, with the staging run
that verified it:

```sh
gh workflow run deploy.yml --repo The-Resonance-Team/ostia \
  -f environment=production -f release-sha=<candidate-sha> \
  -f staging-run-id=<successful-staging-deploy-run>
```

Both paths build the release manifest for the checked-out SHA, run the
access-flows policy gate, and then deploy. Production additionally downloads
the staging evidence and runs the guard before the migration job or any other
production side effect. The guard requires all of:

- the evidence names the same commit and the same `sourceDigest` as the
  regenerated manifest;
- staging actually deployed (`deployed: true`) and its smoke passed;
- the evidence is at most 168 hours old;
- the trigger is a manual `workflow_dispatch` (the approval is the
  production environment's required reviewers).

Deploys are serialized per environment: the concurrency group is
`deploy-<environment>` with `cancel-in-progress: false`, so a running deploy
is never cancelled and two releases cannot interleave writes. A production
dispatch without `staging-run-id`, or with evidence that failed any check,
stops before the migration job.

Because a skipped staging deploy records `deployed: false`, production stays
blocked until `OSTIA_DEPLOY_ENABLED=true` has run staging successfully.

## Activation checklist (currently blocked by ADR 0023)

1. Resolve the compatibility and account blockers above without a paid
   upgrade, trial or billable resource. Any change to the spending policy
   requires a separate explicit maintainer decision first.
2. Verify the real identity implementation, worker and private TCP path;
   do not confuse their fixtures or primitives with complete runtimes.
3. Add an idempotent provider adapter at `infra/<environment>/deploy.sh` for
   the verified target. It receives `OSTIA_ENVIRONMENT` and `RELEASE_SHA`.
   Cover successful and failed provider calls with simulated CLIs before any
   authorized live test. The current refusal tests do not cover a successful
   provider deployment.
4. Remove the checked-in hosting block only in the reviewed implementation
   of the verified free runtime. Keep staging resources separate from
   production and provide the environment values without committing secrets.
5. Only after those steps, set `OSTIA_DEPLOY_ENABLED=true` for staging,
   dispatch once, and retain the hosted `smoke.ok` and staging artifact.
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

1. Re-run staging for the previous known-good SHA first (it produces fresh
   evidence), then dispatch production for that SHA with the new staging run
   id. The workflow checks out the SHA, so rollback is the same guarded code
   path as a deploy; the guard never has an emergency bypass.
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
