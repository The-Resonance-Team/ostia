# Onboarding a beta user's subdomain

How a beta user gets `<slug>.<base domain>`, signs in, and keeps a session on
their own host. The design is [ADR 0022](../adr/0022-wildcard-hosts-and-tenant-sessions.md);
this page is the operational checklist.

## 1. Admit the identity

The beta is invite-only. A platform admin does one of:

- `POST /beta/invites` with `{ "email": "user@example.com", "role": "owner" }`
  from a signed-in admin session on any tenant host. The answer contains the
  invite token **once**; give it to the user out of band. It expires after 14
  days by default (`OSTIA_BETA_INVITE_TTL_SECONDS`).
- Provision directly when the email is in `OSTIA_PLATFORM_ADMINS`.

A user with an existing membership is never blocked by the invite requirement:
onboarding is idempotent and returns the Workspace they already have.

## 2. Create the Workspace

Onboarding is the one transaction that creates the user, the Workspace, the
owner membership and the subdomain row:

```ts
await workspaces.onboard({
  identity: { issuer, subject, email, displayName },
  workspaceName: 'Personal Workspace',
  betaInviteToken, // required unless the email is a platform admin
});
```

The slug is the Workspace name normalized to a DNS label (or an explicit
`slug`), reserved labels such as `www`, `api` and `auth` are refused, and a
taken slug is a conflict. The invite is consumed in the same transaction, so a
failed onboarding leaves no user and no consumed invite.

## 3. DNS and TLS

- `*.ostia.example` (the real domain lives outside this repository) resolves
  to the ingress; one wildcard certificate covers the apex and first-level
  tenant hosts (Universal SSL on Cloudflare, DNS-01 renewal).
- The apex is the sign-in surface; a tenant host is only valid when a
  `workspace_domains` row exists for it.

## 4. Sign-in

1. The browser starts at the apex, `GET /auth/sign-in?returnTo=...`.
2. The identity provider redirects back to the single exact apex callback,
   `GET /auth/callback`.
3. The callback hands a single-use, short-lived code to the tenant host,
   `GET /auth/handoff`, which sets `ostia_session` with no `Domain` attribute.
4. Every request then resolves host, Workspace and principal in that order.

A cookie from another subdomain is simply not found; a valid session whose
membership was removed is a 403.

## 5. What the user sees

The dashboard on their subdomain, with Settings → **Free beta** describing the
rules, the fair-use table and the data controls (export, schedule deletion,
cancel).

## Checklist

- [ ] Invite created (or platform-admin provisioning confirmed).
- [ ] `workspaces.onboard` succeeded; `workspace_domains` has the host.
- [ ] Wildcard DNS and TLS answer for the new host.
- [ ] Sign-in round trip lands on the tenant host and sets the host-only cookie.
- [ ] `GET /beta` returns the rules and the user's limits.
- [ ] The user can export their Workspace.
