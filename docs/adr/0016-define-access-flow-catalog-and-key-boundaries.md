# Define access Flows in a validated catalog and scope keys to their service

Control defines access Flows and their rules in versioned YAML reviewed in the repo. The catalog covers the provider registry, and the API enforces the deployed policy. CI validates the map and verifies that retired Flow IDs remain reserved. This moves the target architecture beyond [ADR 0015](./0015-predefine-control-flows-and-delegate-mcp-access.md), whose contracts describe the previous runtime until cutover.

## Credential boundaries

- A **single-account Direct key** is bound to one account and any explicitly approved resource. Use a provider-issued credential when the provider can enforce that scope, as with R2. If the provider lacks a sufficiently scoped native credential, Control can issue a key for the exact service, account, resource and operations its adapter can enforce.
- A **balanced Direct key** authorizes one provider, service and operation. Control routes among approved accounts with verified quota and equivalent targets. Firecrawl and Context7 use separate keys with a common Search response contract. This replaces Unified Search keys.
- An **AI Inference key** can authorize compatible inference across explicitly approved providers, models and account scopes. Each candidate must implement the same requested inference contract and pass measured quota admission. Routing keeps model substitutions within the grant. The first policy keeps this Flow disabled pending a scoped handler and usable account quota evidence.
- **MCP authorization** stays an independent OAuth grant. Explicit account lists stay bound to stable identities. Full accounts includes future eligible accounts inside the approved service and provider scopes. Broader model, service, provider or operation access requires a new grant.

## Flow lifecycle

- **Disabled** suspends issuance, rotation and new Control-routed calls. Valid Control grants resume within their existing scope once the Flow is enabled. A provider-issued key continues to follow the issuer's expiry and revocation state. Policies can disable an issuance path such as new-bucket provisioning independently of the Flow.
- **Retired** permanently closes the Flow, revokes Control grants, and queues native revocation with a status that tracks provider confirmation. Retained Flow instances and Runs remain available for investigation and revocation retries. The retired ID cannot be reused.
