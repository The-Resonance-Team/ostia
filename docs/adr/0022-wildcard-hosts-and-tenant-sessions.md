# Serve tenants on wildcard subdomains with host-scoped sessions

> **Status:** Proposed (draft from the Wave 1.3 spike, 2026-12-16).

## Context

Each beta user gets a Personal Workspace on its own subdomain. Sign-in and the identity-provider callback are a separate concern from the tenant session. The spike measured one wildcard certificate for the apex and all tenants, host-based routing for two users, host-only cookies, and a deliberate domain-wide cookie misconfiguration
([evidence](../migration/wave1/13-spikes.md#spike-1---wildcard-hostname-tls-and-sign-incallback-with-two-users)).

## Decision

Serve tenants on `*.ostia.example` behind Cloudflare (Universal SSL covers the
apex and first-level wildcards), resolve the Workspace from the `Host` header,
and set a host-only `HttpOnly; Secure; SameSite=Lax` session cookie per tenant.
Register exactly one identity-provider redirect URI on the apex; after the
callback, hand a single-use, short-lived code to the tenant host, which sets its
own session cookie. Never set the tenant session cookie with
`Domain=ostia.example`, and always check that the session user matches the host
tenant.

## Consequences

- The identity provider needs only one exact callback URI, which works with providers that do not allow wildcard redirect URIs.
- A domain-wide cookie is delivered to every tenant; the host/session check is required even though the cookie is host-only by design.
- Wildcard certificate renewal needs DNS-01 access.
- The handoff code must be single-use, short TTL and bound to the identity session.
