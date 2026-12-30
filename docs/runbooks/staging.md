# Staging environment runbook

Status: **pipeline ready, hosting decided, infrastructure not provisioned**.
ADR 0019 selects Fly.io Machines for the beta bundle, ADR 0020 managed
PostgreSQL for durable state and ADR 0021 Singapore as the single region; the
domain and identity provider are still one-time setup. Until the adapter and
the GitHub environment values exist, the deploy workflow validates the
environment and explicitly performs no deployment; it never fakes one.

## What is wired

| Piece                 | Where                                                              | Behavior                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy workflow       | `.github/workflows/deploy.yml`                                     | Staging deploys automatically after a successful `release` run on main, from the same commit. Production is a manual dispatch with the candidate SHA and the staging run that verified it, and is refused by the guard otherwise. |
| Environments          | GitHub repository settings                                         | `staging` and `production` each own their variables and secrets. Production should require reviewers; staging should not share its credentials.                                                                                   |
| Environment manifest  | `infra/environments/environments.json`                             | Required variable names, URL keys and the only keys allowed to share a value. Checked by `scripts/ci/check-environments.mjs` in CI and in the deploy job.                                                                         |
| Example configuration | `infra/environments/staging.env.example`, `production.env.example` | Fake values only, all hosts under `.invalid`.                                                                                                                                                                                     |
| Migration job         | `apps/worker/src/migrate-cli.ts`                                   | Runs `bun run migrate` with `DATABASE_URL` before the deploy step. Advisory-locked, transactional, checksum-verified.                                                                                                             |
| Smoke                 | `scripts/deploy/smoke.mjs`                                         | Calls `/health`, `/ready` and `/version` and checks the deployed SHA.                                                                                                                                                             |
| Staging evidence      | `scripts/deploy/record-staging.mjs`                                | Records the SHA, source digest, deployed flag and smoke result as the `staging-evidence` artifact. Production reads it.                                                                                                           |
| Production guard      | `scripts/deploy/guard.mjs`                                         | Refuses production unless staging deployed and smoked the same SHA and source digest within 168 hours, on a manual dispatch.                                                                                                      |
| Deploy adapter        | `infra/<environment>/deploy.sh`                                    | Not committed yet. `scripts/deploy/deploy.mjs` refuses to run without it.                                                                                                                                                         |

## Readiness before migrations

`scripts/deploy/readiness.mjs` checks the deployment flag, presence of `DATABASE_URL`,
an HTTPS `OSTIA_API_URL` origin and a nonempty adapter file at
`infra/<environment>/deploy.sh`. The summary
lists missing names only. A disabled staging run records pending evidence and skips
migration, deploy and smoke, even if a database is already configured. An enabled
but incomplete target fails before migration. Production must also pass the existing
promotion guard and cannot proceed with deployment disabled.

To verify configuration, dispatch staging with deployment disabled. The summary
should list only `OSTIA_DEPLOY_ENABLED` once these prerequisites are present.
This checks the workflow inputs. The remaining platform and identity setup is in
[the staging bring-up checklist](./staging-bringup.md).

## One-time GitHub setup

Create both environments under **Settings → Environments**:

1. `staging`: no required reviewers, deployment branches limited to `main`.
2. `production`: required reviewers and the same branch limit.

Then add the values. The names are identical in both environments; the
values must not be, except the keys the manifest marks shared
(`OSTIA_LOG_FORMAT`).

| Kind     | Name                   | Staging                   | Production                  |
| -------- | ---------------------- | ------------------------- | --------------------------- |
| Variable | `OSTIA_DEPLOY_ENABLED` | `false` until the adapter | `false`                     |
| Variable | `OSTIA_API_URL`        | staging API origin        | production API origin       |
| Variable | `OSTIA_WEB_URL`        | staging web origin        | production web origin       |
| Variable | `IMAGE_REPOSITORY`     | staging image repository  | production image repository |
| Variable | `OSTIA_LOG_FORMAT`     | `json` (shared)           | `json`                      |
| Secret   | `DATABASE_URL`         | staging PostgreSQL        | production PostgreSQL       |
| Secret   | `KMS_KEY_ID`           | staging key               | production key              |
| Secret   | `OAUTH_CLIENT_ID`      | staging OAuth client      | production OAuth client     |

Hosting-specific values (container registry token, DNS credentials, TLS
issuer) are added to the same table when the Fly.io adapter is provisioned
(ADR 0019).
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

## Activation checklist (ADR 0019-0022 accepted)

1. Provision the Fly.io app, its managed PostgreSQL and the Cloudflare DNS/TLS
   for the beta domain in Singapore (ADR 0019-0021).
2. Add the provider adapter at `infra/<environment>/deploy.sh`. It receives
   `OSTIA_ENVIRONMENT` and `RELEASE_SHA` and must be idempotent.
3. Provision staging resources under a separate project/account from
   production, with its own database, KMS key, OAuth client and image
   repository.
4. Fill the GitHub environment variables and secrets above; set
   `OSTIA_API_URL` to the real staging origin.
5. Set `OSTIA_DEPLOY_ENABLED=true` for staging only, dispatch once, and keep
   the `smoke.ok` line as evidence.
6. Enable production only after staging has run for a release cycle.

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
bun run check
bun run test
bun run build
```
