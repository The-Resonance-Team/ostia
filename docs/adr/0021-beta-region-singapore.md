# Run the beta in one region: Singapore (ap-southeast-1)

> **Status:** Accepted (2026-12-16, maintainer approved). Revisit when beta
> users appear outside Vietnam.
> [0023](./0023-free-only-hosting.md) replaces the paid container topology.
> Singapore remains preferred, but the placement and private connectivity of
> any selected free runtime and database still require verification.

## Context

The beta user is in Vietnam (Asia/Ho_Chi_Minh). Latency to the database
dominates API latency, so the database and the API must be in one region.
Measured TCP connect from Ho Chi Minh City (AWS S3 regional endpoints, six
samples, median): Singapore 50 ms, Mumbai 101 ms, Tokyo 130 ms, Oregon
220.5 ms, Sydney 230.5 ms, Frankfurt 232.5 ms, Virginia 266 ms
([evidence](../history/wave1/13-spikes.md#spike-4---region)). Repeat runs kept
Singapore first but varied the absolute medians.
Vercel, Fly.io, Render, Railway, Neon and Supabase all offer a Singapore region.

## Decision

Use Singapore (`ap-southeast-1`) as the single beta region for PostgreSQL, the
container bundle, and regional edge configuration.

## Consequences

- Database round trips are the best of the measured regions from the beta user's network area (about 50-90 ms across runs).
- One region has no failover. Until a second region is justified, recovery depends on the provider's backups and the restore drill.
- The measurement must be repeated from user locations outside Vietnam, and from a real user device rather than a development host.
