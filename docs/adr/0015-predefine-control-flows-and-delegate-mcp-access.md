# Predefine Control Flows and delegate cross-service access to MCP

[ADR 0016](./0016-define-access-flow-catalog-and-key-boundaries.md) records the target catalog and credential boundaries for the next cutover.

Control defines and versions Flow policies in code so operators can select a Flow and supply only the inputs needed for their request. API Keys starts issuance of provider-enforced Direct keys and Control-issued Unified keys for search systems. MCP clients receive a separate OAuth 2.0 grant for the tools they use.

## Considered options

- Operator-authored Flow drafts and published revisions required a separate policy setup before an AI key could be issued. Code-defined policies make a supported Flow available when its adapter and account are ready. Run history retains the policy revision and decision evidence.
- An API key spanning multiple service categories would duplicate the permissions an MCP client can request through consent. A Unified key gives search integrations a dedicated credential for routed Search and is the intended credential for a future Control SDK's search integration.

## Consequences

- The service catalog describes access support per mode. Inventory visibility alone does not establish credential issuance or dispatch support.
- Cloudflare Access verifies the operator. MCP consent presents Read, Write and Full access before service and provider selection. Read covers inspection and search. Write covers creation and modification. Full access adds deletion within the grant. The client and effective grant are shown before approval. Each MCP operation is authorized against that grant before Control routes it.
- Full accounts explicitly includes future eligible accounts within the selected service and provider grants. A manually selected subset is fixed to its account identities.
- The Search API maps upstream results to a shared response contract for callers and the future SDK.
- The Flow list is the entry point for managing Flow instances and inspecting their related resources, keys and Runs. A Flow instance persists through additional issuance, key rotation and revocation. When an adapter supports it, provisioning a resource and issuing its Direct key can be one transaction started at issuance.
- Control is pre-production. The cutover removes operator-authored Flow policy endpoints and the previous gateway key contracts without a compatibility period.
