# Model each Provider signup as an Account under the Provider

One credential set per Provider cannot express what the free tiers actually are: a person can sign up for Supabase twice with different emails, and each signup has its own API key and its own free allowance. So a `Provider` now holds one or more `Account`s - a label, an optional note and email, the Credential fields per Capability, and the metadata the provider's API reports for it. The Credentials file becomes `Provider → Account → Capability → field` with a `__version` marker; a legacy document is migrated to the `default` account on read, and the environment fallback applies to the `default` account only, because an environment variable cannot hold one value per account. Routing keeps its ladder one level deeper: pinned Provider wins, then the Account with the highest Quota headroom, ties round-robin; every decision records the Account. Quota counters and exhaustion markers are keyed by `(provider, account, capability)` because the allowance belongs to the Account, not the Provider. The MCP adapter exposes accounts only masked, through a `whoami` tool.

## Consequences

- Existing installations keep working: the `default` account reads the old shape and the old environment variables.
- Requests may name an `account` to narrow routing; without one the router picks by headroom.
- A credentials file is now meaningful only per account: a token stored for one account is not visible to another, on purpose.
- Deleting an Account removes Credentials only; resources created at the Provider stay and must be cleaned up there.
