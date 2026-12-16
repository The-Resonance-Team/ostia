# Compensate failed resource provisioning

Cloudflare bucket creation and token issuance cross independent provider APIs. A provisioning Run commits only after the resource, scoped key and Control records are confirmed. If any step fails before commit, the Run revokes or removes every effect it created, so a failed Run does not leave an unmanaged resource or an active key.

## Consequences

- The Run records its steps and ownership evidence before proceeding. Rollback remains pending until the provider confirms cleanup.
- Existing resources, unrelated credentials and the audit trail survive rollback.
