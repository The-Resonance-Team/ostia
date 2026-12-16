# Version provider quota policies in code

Control keeps official free and paid allowance rules as reviewed, versioned code constants. A documented limit can apply only when the provider API verifies the account's eligible plan and measures usage for the corresponding scope, metric and window, so a pricing-page change cannot silently admit paid usage.

## Consequences

- The review workflow checks official sources and proposes changes through the repository's normal review path.
- Provider snapshots, independent Control counts, and reconciliation results are runtime data. Stored observations cannot change an allowance rule.
