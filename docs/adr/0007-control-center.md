# Run the control center as a Vercel-hosted NestJS API plus Next.js dashboard, with Cloudflare holding durable state

> **Status (Ostia, 2026-12-16): superseded in part.** The runtime substrate
> (Vercel compute, Cloudflare durable state and the VM-hosted TCP proxy) is
> replaced by the hosting and state decision in Ostia's source plan, ADR queue
> item 3. The principles still apply: the control plane stays separate from the
> TCP data plane, quota routing fails closed, and Credentials stay behind
> adapters.

We need one place to configure, manage and route work across free-tier providers (Cloudflare, Oracle Cloud, Vercel and later others), so requests such as "send a notification" or "give me network configuration" go to whichever provider still has free allowance. We put it in a new `control/` namespace: a NestJS API (SWC compiler, Bun runtime) and a Next.js UI cloned from a full-featured open-source shadcn admin dashboard and then customized. Compute runs on Vercel where possible (Vercel documents zero-config NestJS support and container-image functions); durable state - provider inventory, quota counters, routing decisions - lives in Cloudflare KV/D1/R2 because Cloudflare Free is the most sustainable free substrate for storage; credentials never enter the repo and are grouped by feature behind credential adapters. Routing pins a provider when a request names one, otherwise picks the provider with the highest remaining quota headroom (percentage), breaking ties round-robin, and records every decision; an unknown quota counts as exhausted (fail-closed, ADR 0001). The MySQL data-plane proxy is the one part that cannot run on Vercel: serverless functions cannot hold long-lived TCP listeners, so it runs as a process on a VM (Oracle A1 when capacity exists, xiroserver for now).

## Considered Options

- **Cloudflare Workers only**: rejected because the user wants NestJS + SWC + Bun, and Workers cannot hold inbound TCP listeners for the proxy either.
- **Oracle A1 only**: rejected because the user prefers Cloudflare/Vercel for sustainable free operation; A1 stays for the TCP proxy and heavy jobs.
- **Dashboard as the product**: rejected; the control plane is the product and the dashboard is its UI.

## Consequences

- Two runtimes to operate (Vercel compute, Cloudflare storage), plus one VM process for the proxy.
- Quota data is cached; a provider that exhausts its allowance between refreshes can still return an error, so adapters must surface it and mark the provider exhausted immediately.
