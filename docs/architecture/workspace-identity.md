# Workspaces, ingress, identity and the Credential store

Wave 2.1 foundation. The code lives in `apps/api/src/platform/`:

- `workspaces/` - slug rules, host parsing and Workspace ownership.
- `identity/` - principals, sessions, handoff, redirect rules and ingress.
- `credentials/` - envelope encryption, key versions and the Credential store.
- `http/` - controllers, guards wiring and the platform error filter.

The PostgreSQL schema is `packages/db/migrations/0001_workspaces_identity.sql`,
`0002_credential_store.sql` and `0003_force_tenant_rls.sql`; the two-Workspace
seed is `packages/db/seeds/0001_two_workspaces.sql`.

## Request order: host, then Workspace, then principal

Every request goes through the ingress before any route runs:

1. **Host** is read from `Host`, or from `X-Forwarded-Host` only when
   `OSTIA_TRUST_PROXY` says a forwarding ingress is in front. It is
   normalized (case, port, trailing dot) and rejected if it is a list, carries
   userinfo, a path or an invalid port.
2. **Scope** is classified against `OSTIA_BASE_DOMAIN`. The apex is the
   sign-in surface; a single-label subdomain is a tenant; every other host is
   untrusted and never looked up.
3. **Workspace** is resolved from `workspace_domains` (host is the primary
   key). An unknown tenant host is a 404 before any tenant table is read.
4. **Principal** is resolved inside that Workspace: a bearer gateway key or
   MCP OAuth grant first, then the host-only session cookie.

Guards then require what a route needs: `TenantGuard` (a resolved tenant),
`PrincipalGuard` (any of the three principal kinds), `OperatorGuard` (a
signed-in browser user) and `ApexGuard` (the identity callback surface).

## Workspace onboarding

`WorkspaceStore.onboard` runs one transaction with a per-identity advisory
lock:

1. map the external identity to one user (identity issuer + subject, unique
   email across users);
2. if the user already has a Workspace membership, return it unchanged
   (idempotent, including concurrent calls);
3. otherwise normalize and validate the slug, insert the Workspace, the owner
   membership and the `<slug>.<base domain>` host row, and audit the action.

Slugs are DNS labels: lowercase ASCII, one hyphen between words, at most 63
characters, no leading/trailing hyphen, no `xn--` lookalike. Reserved labels
(`www`, `api`, `admin`, `auth`, `mcp`, ...) are rejected. A slug claimed by
another Workspace is a conflict; the unique index is the final guard.

## Sessions and the apex callback

Per [ADR 0022](../adr/0022-wildcard-hosts-and-tenant-sessions.md):

1. The browser starts at the apex; one identity session is stored (token
   hash only) with the `returnTo` target and a `state` hash.
2. The identity provider callback returns to the apex. The state must match,
   the identity is exchanged, and the user must already exist.
3. The callback picks exactly one target Workspace the user is a member of
   (from `returnTo` or the first membership), mints a single-use handoff code
   bound to that Workspace and host, and redirects to the tenant host.
4. The tenant host consumes the code (single use, short TTL, host and
   Workspace must match) and sets `ostia_session`: `Path=/; HttpOnly;
SameSite=Lax; Secure` and **no Domain attribute**. The apex never sets a
   tenant cookie.

Each browser request then checks host + session + membership together. A
cookie from another host is simply not found; a valid session whose
membership was removed is a 403.

`returnTo` accepts a same-host path or an absolute http(s) URL on the
configured domain. Another origin, a protocol-relative path, a backslash
trick or a non-http scheme is rejected with a 400.

## Three principal kinds

| Kind            | Credential                   | Scope                       |
| --------------- | ---------------------------- | --------------------------- |
| `operator_user` | host-only session cookie     | one Workspace, one role     |
| `gateway_key`   | `ostia_gk_...` bearer token  | one Workspace, named scopes |
| `mcp_oauth`     | `ostia_mcp_...` bearer token | one Workspace, OAuth grant  |

All three are resolved in the host's Workspace, so a token minted for
Workspace A is not found at host B. Tokens are stored as SHA-256 hashes.

## Credential store

Each Credential field is one row in `credentials`, addressed by Workspace,
Provider, Account, Capability and field:

- A random 256-bit data key (DEK) encrypts the value with AES-256-GCM. The
  authenticated context binds Workspace, address and row version.
- The DEK is wrapped by a key-encryption key from the keyring; the row records
  the **key version** that wrapped it. The context is bound into the wrap too,
  so moving a ciphertext to another row or Workspace fails authentication.
- `rotate` re-encrypts under the active key version and bumps the row version;
  `recover` restores a ciphertext backup under the active key. Both write an
  audit row with the from/to versions, never the value.
- A missing key version, a KMS failure or a failed authentication throws. A
  read never falls back to an empty or partial value; the API answers 503 and
  audits the failed read.

Key material lives only in the environment: `OSTIA_KMS_KEYS` is a JSON object
of key version to base64url 256-bit key, `OSTIA_KMS_ACTIVE_KEY` names the
version new writes use. Old versions stay configured until every row has
rotated.

## Tenant isolation

Tenant tables (`workspace_memberships`, `sessions`, `auth_handoff_codes`,
`gateway_keys`, `mcp_oauth_grants`, `audit_events`, `credentials`) have
row-level security enabled **and forced**. The deploy runs the migration job
and the API with the same `DATABASE_URL`, so the serving role may own these
tables; forcing the policy keeps it subject to RLS instead of silently
bypassing it. The app runs each tenant transaction with
`SET LOCAL app.workspace_id` ([ADR 0020](../adr/0020-postgresql-durable-state.md));
a transaction without context sees no tenant row, whatever role it uses. A
non-owner serving role remains the deployment target, and a superuser or
`BYPASSRLS` role always bypasses RLS by PostgreSQL's own rules.
`workspace_domains` is the routing table and is deliberately global: it holds
only host, Workspace id and kind.

## Configuration

| Variable                       | Meaning                                               | Default                  |
| ------------------------------ | ----------------------------------------------------- | ------------------------ |
| `DATABASE_URL`                 | PostgreSQL connection                                 | required                 |
| `OSTIA_BASE_DOMAIN`            | the one accepted domain suffix (apex)                 | empty: no tenant routing |
| `OSTIA_PUBLIC_SCHEME`          | scheme of cross-host redirects                        | `https`                  |
| `OSTIA_TRUST_PROXY`            | trust `X-Forwarded-Host`                              | off                      |
| `OSTIA_SECURE_COOKIES`         | add `Secure` to cookies (`0` disables for plain HTTP) | on                       |
| `OSTIA_SESSION_TTL_SECONDS`    | tenant session lifetime                               | 43200                    |
| `OSTIA_IDENTITY_TTL_SECONDS`   | apex sign-in lifetime                                 | 600                      |
| `OSTIA_HANDOFF_TTL_SECONDS`    | handoff code lifetime                                 | 60                       |
| `OSTIA_KMS_KEYS`               | JSON key version map                                  | none: fail closed        |
| `OSTIA_KMS_ACTIVE_KEY`         | active key version                                    | none                     |
| `OSTIA_AUTH_FIXTURE`           | expose the fixture identity provider (`1`)            | off                      |
| `OSTIA_BETA_ADMIN_TOKEN`       | bearer token of the beta administration surface       | empty: disabled          |
| `OSTIA_ACCOUNT_RETENTION_DAYS` | restorable window after an account deletion           | 30                       |
| `OSTIA_EXPORT_TTL_SECONDS`     | download window of an account export                  | 86400                    |

## Deferred to 2.2 and 2.3

- The web shell and the full API composition root (2.2): these routes are the
  minimal identity surface, not the dashboard.
- A real identity provider: the deployment chooses one later; without it
  sign-in answers 503. `OSTIA_AUTH_FIXTURE` exists for tests only.
- Credential UI and key issuance for gateway/MCP principals beyond the
  foundational tables (2.3 and Wave 6).
- The import of the Hub hosted D1 snapshot (Wave 7).
