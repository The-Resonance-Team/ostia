# Scope unified keys to operations and verified accounts

The Flow and gateway contracts described here were superseded by [ADR 0015](./0015-predefine-control-flows-and-delegate-mcp-access.md). The stable account identity and verified quota rules still apply.

A gateway access key grants one Control gateway operation. Operators can select specific accounts or explicitly include all eligible accounts, including accounts onboarded after issuance. AI requests also apply the published Flow's account and model scopes. Direct access keys retain the resource scope set by their provider. [Access key trust boundaries](./0010-control-access-keys.md)

Store selected-account grants and newly published Flow scopes against stable Control account IDs so renames preserve authorization and recycled labels require a new grant. A legacy named Flow scope whose original account ID cannot be proven requires reselection and publication. This keeps older policies from silently gaining authority over a new account that happens to use the same label.

Route quota-consuming requests only when the provider's measurements identify a usable quota scope and contain current allowance and usage. Different credential keys for a Context7 personal teamspace share one ledger. A provider whose usage API omits a stable entitlement identity uses a conservative single pool where Control already measures its allowance. Credential access checks and quota verification have separate results.
