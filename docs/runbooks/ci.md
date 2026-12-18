# CI runbook

## Lane model

`.github/ci-lanes.json` is the source of truth for the CI lanes and
`.github/security-lanes.json` for the security lanes. The `ci-success` and
`security-success` jobs pass their `needs` context to
`scripts/ci/check-lanes.mjs`, which fails when:

- a required lane is missing from `needs`;
- a required lane failed or was cancelled;
- a lane was skipped without an `optional` entry that documents why;
- a lane is wired into `needs` but not declared in the manifest.

A stub lane still runs and prints an explicit notice. Silence is never a pass.

## CI lanes

| Lane                     | What it proves                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`                 | Prettier on the files changed since the base; ported files excluded.                                                                                            |
| `lint`                   | oxlint over every workspace.                                                                                                                                    |
| `typecheck`              | Turbo typecheck plus the API scope guard.                                                                                                                       |
| `unit`                   | Every wired unit test in every workspace.                                                                                                                       |
| `provider-fixtures`      | Ported Provider contract fixtures. Providers without a fixture, or blocked by a replace-owned module, are listed by `scripts/ci/provider-fixtures.mjs`.         |
| `api-db-job-integration` | API integration over HTTP and the worker migration job against a throwaway PostgreSQL service.                                                                  |
| `ui-playwright`          | The web shell specs and the host-mapped login/onboarding spec over the apex and two subdomains (PostgreSQL service). Feature specs stay parked until Waves 2-5. |
| `mcp-oauth`              | Remote MCP OAuth consent and scoped token.                                                                                                                      |
| `proxy-tcp`              | TCP relay unit tests and the MySQL end-to-end test.                                                                                                             |
| `build-deployables`      | Every app is a complete deployable and the whole workspace builds.                                                                                              |
| `access-flows`           | The Flow catalog validates against its schema.                                                                                                                  |
| `environment-config`     | Staging and production values are separate and fake-only.                                                                                                       |
| `release-guard`          | Deploy-guard, policy-gate, threat-model and workflow-invariant tests, then a real release manifest and its policy gate.                                         |

## Security lanes

| Lane                | What it proves                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `secret-scan`       | Gitleaks over the working tree and full history.                                                                                     |
| `dependency-review` | High-severity dependency changes on pull requests. Runs only on PRs and is optional until a maintainer enables the dependency graph. |
| `dependency-audit`  | `bun audit --audit-level high` over the installed tree.                                                                              |
| `action-pinning`    | Every workflow and composite action reference is a full commit SHA.                                                                  |

## Required checks

The repository is on the free plan, so GitHub rulesets are not available.
Treat `ci-success` and `security-success` as required by process: a PR is
squash-merged only when both are green. When rulesets become available, mark
exactly those two aggregate jobs as required rather than every lane.

## Adding a lane

1. Add the job to `ci.yml` (or `security.yml`).
2. Add it to the success job's `needs` list.
3. Add it to the matching manifest, with a `stubs` or `optional` note when it
   is partial or may skip.
4. Update the table above.
5. Run the gate locally:

```sh
# One successful lane is not enough: the gate names every missing lane and exits 1.
NEEDS='{"format":{"result":"success"}}' bun scripts/ci/check-lanes.mjs --manifest .github/ci-lanes.json
```

## Hooks

- `pre-commit`: staged credential scan, lint-staged, workspace typecheck and
  tests.
- `commit-msg`: Conventional Commits.
- `pre-push`: `OSTIA_PRE_PUSH=1` runs check and tests; CI always runs them.
