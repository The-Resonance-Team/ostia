# Select deployments with release tags, not a deployment toggle

> **Status:** Accepted (maintainer selected RC staging and stable production).
> Replaces the trigger and manual-dispatch assumptions of the staging runbooks.
> [ADR 0023](./0023-free-only-hosting.md) remains the independent cost boundary.

Deploy only on a newly created `vX.Y.Z-rc.N` tag for staging or `vX.Y.Z` tag
for production. Numeric components have no leading zeros, and RC numbers
start at 1. Ordinary pushes and release-candidate artifact builds do not
deploy. There is no deployment toggle or arbitrary-SHA dispatch fallback.

The tagged commit must be merged into `main` and have completed successful
main-branch CI, security, CodeQL and release runs. The tag, checkout and event
SHA must agree, including annotated tags. Reject deleted, replaced, malformed
and unmerged tags, and recheck the remote tag after environment approval.
Tags select the candidate; they do not bypass approval, readiness or cost
policy. No live tags or hosted deployments are part of this workflow change.
Production candidate selection also checks that its environment already
exists with required reviewers; a tag must not auto-create an unprotected
environment when maintainer setup is incomplete.

Preserve the verified tag ref object across the approval checkout, not just
its peeled commit. Release eligibility verifies the downloaded manifest and
provenance for the actual built commit and run/attempt: `workflow_run`
metadata can name a newer main tip. The deploy job checks that artifact
against its regenerated source digest before migration.

A stable tag promotes only the same commit as a successful RC of the same
version. Select its staging run automatically, then re-download its evidence
and compare the source digest to the regenerated manifest before migration.
Staging evidence schema 2 records `releaseTag`; schema 1 evidence cannot
authorize a tag promotion. Keep the 168-hour freshness limit, per-environment
serialization and the production environment's required reviewers. No passing
RC evidence means no production deployment, even if a stable tag exists.

This replaces the former main-release-to-staging chain and manually supplied
production SHA/run id. It makes the release choice visible in Git without
weakening the existing safeguards. Tag protection rules and environment tag
allowlists are maintainer-owned prerequisites, not settings this change
silently enables. Do not reuse or move a release tag for rollback; use a new
RC/stable version on the known-good commit and fresh staging evidence.
