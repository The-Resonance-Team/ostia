# Model every free-tier platform as a Provider with a capability taxonomy and three adapter depths

> **Status (Ostia, 2026-12-16): superseded in part.** The mandatory adapter
> depths (`inventory`, `act`, `provision`) are replaced by provider-first
> operation support in Ostia's source plan, ADR queue item 1. The
> Provider/Capability taxonomy still applies.

Attaching all free platforms to the control center needs one vocabulary: a `Provider` is a platform (all 17 from the free-resources notes plus Vercel), a `Capability` is a canonical feature group, and one adapter per Provider and Capability. The Capability set is `notifications, network, database, storage, cache, queue, compute, monitoring, ai, search`: Providers declare only the Capabilities they really serve. An adapter has three possible depths - `inventory()` (list resources and report quota headroom, mandatory), `act()` (execute one operation such as sending a notification), and `provision()` (create or destroy resources). Wave one implements inventory everywhere and act where execution is meaningful; provision follows for database and storage, where creating resources carries real risk. A Provider without Credentials stays registered with `configured: false`, so enabling a platform later is just adding keys. Verification is contract tests with fakes for every adapter plus live smoke tests only for Providers that hold real Credentials.

## Consequences

- The Provider registry grows without new code per platform; each platform is data (name + capabilities) plus adapters.
- Capability names are a stable public vocabulary: renaming one touches credential grouping, routing, quotas and the UI.
- Adapter depth is per Provider and Capability, so a platform can be inventory-only for compute while acting on notifications.
