# Threat model

Wave 8.1 record for the Ostia control plane. It names every actor that can reach
a surface, the host and Workspace scope that bounds it, and the permissions it
can hold. Each threat below has a mitigation in this repository or an open
ticket for the remaining risk.

Scope: the API, web console, MCP server, worker, TCP proxy, the Credential
store and the release pipeline. Provider platforms are outside the trust
boundary; their answers are untrusted input.

## Assets

- Provider credentials and the key-encryption keys that wrap them.
- Workspace data: connections, Account identities, grants, Flows, Runs,
  quotas, audit events.
- Issued access: gateway keys, MCP OAuth grants, native provider keys.
- Release integrity: the commit, access-flows policy and artifacts that reach
  production.

## Actors, hosts, Workspaces and permissions

Host routing comes first: the apex is the sign-in surface, a tenant subdomain
resolves one Workspace, and an unknown host is a 404 before any tenant row is
read. Permissions are then checked inside that Workspace.

| Actor                           | Host                                                                   | Workspace scope                                             | Permissions                                                                                                                                                                             |
| ------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anonymous visitor               | Apex, tenant subdomain or unknown host                                 | None until sign-in                                          | Read the public sign-in surface only; an unknown tenant host is 404 before tenant tables.                                                                                               |
| Operator user (`operator_user`) | Tenant subdomain with the host-only session cookie                     | Exactly the Workspace resolved from Host, with a membership | `owner`, `admin` or `member` role; `TenantGuard`, `PrincipalGuard` and `OperatorGuard`; manage connections, Credentials, Flows and keys according to role.                              |
| Gateway key (`gateway_key`)     | Tenant subdomain, bearer `ostia_gk_...`                                | One Workspace                                               | Only the named scopes on the key (`requireScope`); no browser session, no role.                                                                                                         |
| MCP OAuth client (`mcp_oauth`)  | MCP endpoint for the tenant                                            | One Workspace, one OAuth grant                              | Grant scopes (Read/Write/Full) plus per-service Account scopes accepted at consent; no other Workspace.                                                                                 |
| Background job                  | Worker process on the private network                                  | The Workspace on the claimed job row                        | The claimed lease only; completion is fenced by lease owner and attempt; RLS hides other tenants.                                                                                       |
| TCP proxy client                | Proxy TCP endpoint                                                     | The Workspace that owns the configured proxy                | Relay to the configured MySQL upstream only; the client cannot choose a target.                                                                                                         |
| Provider upstream               | External Provider API over outbound HTTPS                              | None                                                        | Receives one operation-scoped Credential; never a Workspace session or another Account's key.                                                                                           |
| Release operator                | Protected release tag, GitHub Actions runner, `production` environment | None (release metadata only)                                | Create an RC tag for staging or a stable tag to promote the same verified commit; successful main checks, matching RC evidence, environment approval and policy gate before production. |

## Threats

| ID   | Threat               | Scenario                                                                                                                 | Impact                                                           | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Residual risk or ticket                                                                                                                                                   |
| ---- | -------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T-01 | Credential exposure  | A Credential value reaches a log, an error message, an SBOM, an audit row or another tenant's row.                       | Provider account takeover; cross-tenant access.                  | Per-field AES-256-GCM envelope with key version and AAD binding Workspace, address and row version (`packages/credentials/src/envelope.ts`); `redact` and `redactText` before any output (`apps/api/src/credentials/redact.ts`); bearer tokens stored as SHA-256 hashes (`apps/api/src/platform/identity/principal-store.ts`); audit rows carry versions, never values; release artifacts carry digests and package metadata only.                                                                                                                                                                                        | A compromised KEK exposes rows until they are re-sealed: rotate `OSTIA_KMS_ACTIVE_KEY` and recover under the new version.                                                 |
| T-02 | Wrong tenant         | A request for Workspace A reads or writes Workspace B through a forged host, cookie, token, job or Credential reference. | Cross-tenant disclosure or write.                                | Host-first ingress with unknown host 404 before tenant reads (`apps/api/src/platform/identity/ingress.ts`); forced row-level security with `SET LOCAL app.workspace_id` (`packages/db/migrations/0003_force_tenant_rls.sql`); host-only cookie with no Domain attribute and a single-use, host- and Workspace-bound handoff (ADR 0022); a token minted for A is not found at B; Credential AAD binds the Workspace so a moved ciphertext fails authentication.                                                                                                                                                            | A superuser or `BYPASSRLS` role bypasses RLS by PostgreSQL's own rules; the deploy target is a non-owner role whose local integration failures are tracked in #64.        |
| T-03 | Replay               | A captured handoff code, bearer token, MCP grant or Flow Run request is replayed.                                        | Duplicate issuance, duplicate upstream effect, session fixation. | Handoff codes are consumed exactly once with a short TTL (`apps/api/src/platform/identity/session-store.ts`); key handoff is one-time with a fingerprint; Flow Runs reject a replayed fingerprint (`apps/api/src/flows/resource-runs.ts`); ambiguous upstream failures are never replayed on another credential (Firecrawl `no-ambiguous-replay`); rotate holds a 30-second lock and native revocation is issuer-specific; audit and outbox share one transaction.                                                                                                                                                        | A live bearer token can be replayed until it is revoked; the rotate/revoke race is part of #42.                                                                           |
| T-04 | SSRF                 | A user-controlled host, URL or redirect makes the API or proxy reach an internal service.                                | Metadata or Credential access from the private network.          | Provider adapters use fixed origins with `redirect: 'error'`; the TCP proxy relays only to its configured upstream, not a client-chosen target; `returnTo` accepts a same-host path or an absolute http(s) URL on the configured domain and rejects other origins, protocol-relative paths, backslash tricks and non-http schemes; `X-Forwarded-Host` is trusted only with `OSTIA_TRUST_PROXY`; a Host with userinfo, a path or an invalid port is rejected; endpoints come from code, not request bodies.                                                                                                                | New adapters must keep `redirect: 'error'`; each Provider module carries a fixture or HTTP test for its origin.                                                           |
| T-05 | Upstream timeout     | A Provider call times out after the request may have taken effect.                                                       | Orphan resource or key, double spend, wrong quota, stuck Run.    | A timeout is ambiguous, not a rejection: keep the last-good snapshot and retry (`apps/api/src/modules/firecrawl/connection/errors.ts`); Flow Runs record per-step state and compensation; quota uses guarded reservation plus reconciliation; jobs complete under a fencing condition on lease owner and attempt; every adapter call has `AbortSignal.timeout`.                                                                                                                                                                                                                                                           | An ambiguous timeout can leave an orphan token and race rotate/revoke; tracked in #42.                                                                                    |
| T-06 | Release supply chain | Production deploys a candidate staging never verified, or a tree that does not match the recorded SHA or policy.         | Unreviewed code or a stale access policy in production.          | New RC/stable tag pushes bind to a commit merged into main with successful CI, security, CodeQL and release runs (`scripts/deploy/tag.mjs`, `candidate.mjs`); the remote tag is rechecked after approval. The guard requires the same version's RC, matching SHA/sourceDigest, a real staging deploy, passing smoke and fresh schema 2 evidence before migration or deploy (`scripts/deploy/guard.mjs`). Production uses its approval environment; deploys are serialized; the access-flows policy gate is required; the manifest refuses a SHA that is not checked out. The independent free-only hosting block remains. | Tag protection, environment tag allowlists and reviewer rules are repository settings, not code; configure them through the one-time setup in `docs/runbooks/staging.md`. |

## Negative cases reviewed

Each case is exercised by a test, not only described.

| Case                                                                                 | Where it is tested                       |
| ------------------------------------------------------------------------------------ | ---------------------------------------- |
| Production without staging evidence                                                  | `scripts/deploy/guard.test.mjs`          |
| Staging deploy skipped or blocked                                                    | `scripts/deploy/guard.test.mjs`          |
| Staging smoke failed                                                                 | `scripts/deploy/guard.test.mjs`          |
| Staging evidence for another commit or source digest                                 | `scripts/deploy/guard.test.mjs`          |
| Stale or future-dated staging evidence                                               | `scripts/deploy/guard.test.mjs`          |
| Production without a stable tag push or with another version's RC evidence           | `scripts/deploy/guard.test.mjs`          |
| Deleted, replaced, malformed, unmerged or wrong-commit release tag                   | `scripts/deploy/tag.test.mjs`            |
| Pending or failed main checks, expired artifacts or mismatched staging run evidence  | `scripts/deploy/candidate.test.mjs`      |
| Guard removed from the workflow, or deploys no longer serialized                     | `scripts/ci/check-deploy-guard.test.mjs` |
| Policy missing, unversioned or changed without a manifest update                     | `scripts/release/policy-gate.test.mjs`   |
| Contract edited without a new release manifest                                       | `scripts/release/manifest.test.mjs`      |
| A required threat row is removed or loses its mitigation, or an actor row disappears | `scripts/ci/check-threat-model.test.mjs` |

## Trust boundaries

The release-candidate regressions in `scripts/deploy/release-candidate.test.mjs`
also cover overlapping main commits: run metadata cannot replace proof of the
commit actually built, and incorrect manifest/provenance bindings fail closed.

1. Browser to ingress: everything in the request is untrusted; Host is parsed
   and classified before any lookup.
2. Ingress to Workspace: the host selects one Workspace, and every query runs
   with that Workspace as the RLS context.
3. API to Provider: outbound calls use fixed origins, bounded timeouts and one
   operation-scoped Credential.
4. Proxy to upstream: the client chooses nothing; the stored configuration
   names the one upstream.
5. Release to production: a manifest, staging evidence and the approval
   environment must agree before a deploy starts.

The production candidate check also reads the environment's required-reviewer
rule. It fails closed if the environment is missing, unreadable or has no
reviewers. This prevents automatic creation of an unprotected environment;
maintainers still own the tag protection and environment settings.

## Reporting

Report a vulnerability privately to the maintainers, as described in
[`SECURITY.md`](../../SECURITY.md). Do not open a public issue with exploit
details.
