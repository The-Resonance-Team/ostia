# Onboarding a beta user's subdomain

Each beta user gets one Personal Workspace served at
`<workspace-slug>.<base domain>` (ADR 0022). This runbook takes an operator
from an empty DNS zone to a signed-in user.

## Prerequisites

- The base domain (for example `ostia.example`) is delegated to Cloudflare.
- The API and web bundle are deployed with `OSTIA_BASE_DOMAIN` set to it, and
  PostgreSQL is migrated through `packages/db/migrations/0010_expand_wave8_beta_operations.sql`.
- `OSTIA_BETA_ADMIN_TOKEN` is set on the API (a long random value, kept in the
  deployment secret store - never in the repository).
- The deployment has an identity provider; `OSTIA_AUTH_FIXTURE` is for tests
  only.

## DNS and TLS

1. Apex `A`/`AAAA` (or the platform's CNAME) for the sign-in surface.
2. Wildcard `*.<base domain>` for tenant hosts, pointing at the same ingress.
3. Cloudflare Universal SSL covers the apex and first-level wildcards; a
   custom certificate needs DNS-01 access for renewal.

No per-user DNS record is created: the wildcard answers every Workspace host,
and the API resolves the host to a Workspace row.

## Create access

Invite (email-bound, single use):

```sh
curl -sS -X POST "https://$BASE_DOMAIN/beta/admin/invites" \
  -H "Authorization: Bearer $OSTIA_BETA_ADMIN_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"email":"user@example.com","note":"first cohort"}'
```

The answer contains the invite metadata and the token **once**:

```json
{
  "invite": { "id": "...", "email": "user@example.com", "role": "owner" },
  "token": "ostia_beta_..."
}
```

Send the user `https://<base domain>/auth/sign-in?invite=<token>`. On the first
callback the API creates the user, the Personal Workspace (slug from its name,
default `Personal Workspace` -> `personal-workspace`) and the host row.

Provision a known identity instead (for example a fixture or SSO subject):

```sh
curl -sS -X POST "https://$BASE_DOMAIN/beta/admin/provision" \
  -H "Authorization: Bearer $OSTIA_BETA_ADMIN_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"issuer":"https://idp.example.com","subject":"user-123",
       "email":"user@example.com","workspaceName":"Personal Workspace"}'
```

List and revoke invites with `GET /beta/admin/invites` and
`POST /beta/admin/invites/{id}/revoke`.

## Sign-in path

1. Apex `/auth/sign-in` stores one identity session and redirects to the
   identity provider.
2. Apex `/auth/callback` exchanges the code, finds or admits the user, and
   redirects to `https://<workspace host>/auth/handoff?code=...`.
3. The tenant host consumes the single-use code and sets a host-only
   `HttpOnly; Secure; SameSite=Lax` session cookie.

The cookie is never set with `Domain=<base domain>`, so it is not sent to
another tenant.

## Verify

```sh
dig +short "$WORKSPACE_HOST"          # wildcard answers
curl -sS -o /dev/null -w '%{http_code}\n' "https://$WORKSPACE_HOST/"   # 200
curl -sS "https://$WORKSPACE_HOST/workspace/current" -b "$COOKIE"      # session
```

## Troubleshooting

| Symptom                          | Check                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| 404 Unknown Workspace            | `workspace_domains` has a row for the host and `workspaces.deleted_at` is null      |
| Sign-in redirects but no session | The handoff URL host equals the tenant host; the code is single use and short lived |
| Cookie not sent                  | The cookie has no `Domain` attribute and the browser is on the same host            |
| Wrong tenant behind a proxy      | `OSTIA_TRUST_PROXY` and the proxy's `X-Forwarded-Host`                              |
| Invite refused                   | Invite expired, was revoked, was already accepted, or the verified email differs    |

## Offboarding

The user requests deletion in Settings, or an operator does it on their
behalf. Host routing stops immediately; the Workspace is purged after the
retention window (`POST /beta/admin/purge`). See
[../operations/retention.md](../operations/retention.md).
