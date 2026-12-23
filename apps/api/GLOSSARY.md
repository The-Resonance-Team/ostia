# API glossary

Language of the NestJS API, Provider modules and routing. Shared terms
(**Workspace**, **Provider**, **Account**, **Flow**) are in the root
[`GLOSSARY.md`](../../GLOSSARY.md).

- **Credential** - the secret that lets Ostia act on one **Account** at a
  Provider. Stored sealed per Workspace; deleting an Account removes its
  Credentials only, never resources created at the Provider (ADR 0009).
- **Service connection** - the credential and access state of one Account for
  one Service of the same Provider.
- **Access verification** - evidence that a Provider allowed a credential to
  perform a specific read at a point in time.
- **Provider quota snapshot** - evidence of usage and allowance for one quota
  scope, metric and window at measurement time. Several Accounts can share one
  quota scope (ADR 0011).
- **Permission rejection** - an explicit 401/403 answer from a Provider. An
  **ambiguous answer** (rate limit, timeout, malformed body, upstream fault) is
  not a rejection: it keeps the previous result and asks for a retry.
- **Cloudflare Account ID** - the 32-character identity of one Cloudflare
  account. Overlap and primary selection match on it, never on a display name.
- **Primary account** - the Cloudflare account chosen for one token when that
  token covers several (ADR 0017).
- **Direct key** - a key bound to one Account and explicitly approved resources.
  A **Balanced Direct key** authorizes one Provider, Service and operation and
  lets Ostia **route** among approved Accounts with verified quota and
  equivalent targets. An **AI Inference key** authorizes compatible inference
  across approved Providers, models and Account scopes (ADR 0016).
- **Routing** - choosing which approved Account serves one request under a
  Balanced Direct key or AI Inference key, from verified quota. Includes
  failover when a candidate is rejected or exhausted.
