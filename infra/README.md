# infra

Hosting, network and deployment configuration.

`environments/environments.json` declares staging and production with fake
example values. [ADR 0023](../docs/adr/0023-free-only-hosting.md) supersedes
the paid container plan: this work is free-only, without upgrades or trials.
Cloudflare and Vercel are the permitted targets for any future paid hosting,
not permission to spend now. PostgreSQL stays required (ADR 0020).

There is no verified free-compatible bundle or deploy adapter yet. Both
`scripts/deploy/readiness.mjs` and `scripts/deploy/deploy.mjs` enforce the
checked-in hosting block before migration or a provider invocation. Adding
`<environment>/deploy.sh` does not remove that block. Do not commit a no-op
adapter or treat simulated provider CLIs as evidence of a hosted deployment.
Deployment selection follows [ADR 0024](../docs/adr/0024-tag-based-deployment.md):
`vX.Y.Z-rc.N` selects staging, and `vX.Y.Z` selects production only with matching
RC evidence and environment approval. No deployment toggle is required;
main-branch release artifact builds no longer trigger deployment. The hosting
block remains independent of tags.
See [current blockers](../docs/runbooks/staging.md#current-activation-blockers)
and the [bring-up checklist](../docs/runbooks/staging-bringup.md).

The Hub OCI, MySQL, Tunnel and Vercel configuration is inventoried in
`docs/history/wave0/03-external-baseline.md`; it is not copied here.

Never commit credentials, private hostnames or Terraform state. Use
`.env.example`-style placeholders and fake values in tests.
