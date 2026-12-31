# Run the beta bundle as containers on one managed platform

> **Status:** Superseded by [0023](./0023-free-only-hosting.md) on 2026-12-31.
> The original decision below is historical, not authorization to provision
> or pay for any service.

## Context

The beta has one user, one Personal Workspace, an API, a web app, a background
worker and a TCP proxy for the MySQL data plane. Hub's current runtime is
Vercel for compute, Cloudflare for durable state, and a VM for the proxy
([ADR 0007](./0007-control-center.md)). The spike compared that split with a
managed container bundle on cost, background worker limits, DNS/TLS, network
and operations
([evidence](../history/wave1/13-spikes.md#spike-3---hosting-managed-container-bundle-vs-vercelworker)).

## Decision

For the beta, run the whole Ostia bundle as containers on one managed container
platform - Fly.io Machines is the selected option on the lowest published
bundle estimate in the spike, Railway and Render are acceptable alternates - in
Singapore. Put Cloudflare in front for DNS and wildcard TLS, and run managed
PostgreSQL in the same region. Keep the Vercel/Workers deployment only as the
runtime of the Hub product until the Wave 9 cutover; do not build the beta on
serverless functions.

## Consequences

- The estimated beta cost is $12.50-15.28 per month instead of $27.19-43.19 for the split (dated 2026-12-16; the upper bound is a Singapore estimate because Fly publishes only the 1 GB Singapore price).
- The worker and the TCP proxy have no invocation-duration limit, and the whole bundle shares one private network with the database.
- We own the container images, health checks, restart policy and log routing. The platform owns the hosts.
- One platform and one region mean one outage domain. The disaster plan is provider backups plus the restore drill until a second region is justified.
- The deployment configuration is platform-specific even though the images are portable.
