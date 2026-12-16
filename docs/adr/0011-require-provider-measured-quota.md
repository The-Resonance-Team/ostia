# Require provider-measured quota for routing

Control routes usage only when it has verified the provider's free allowance and has usable provider measurements for the relevant quota window. Control uses the latest usable snapshot as its baseline and tracks subsequent Control usage independently, so routine reads and requests can use cached data while an unmeasured route degrades.

## Consequences

- For a pinned request, the quota gate still applies.
- A local counter can reduce the usable remainder between provider measurements. A new provider snapshot takes precedence over the local projection and is reconciled against the comparable counter.
