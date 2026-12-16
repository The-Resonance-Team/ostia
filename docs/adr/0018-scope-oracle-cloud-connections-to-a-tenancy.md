# Scope Oracle Cloud connections to a tenancy

An Oracle Cloud Account connects to one resource tenancy, and multiple Accounts can target the same tenancy because OCI IAM grants permissions to signing principals. An Account supplies default API signing credentials, region, and compartment. Each Service connection can select its own signing credentials for that tenancy and its applicable resource scope.

## Consequences

- Existing Service connections retain their effective scope, including values supplied by environment configuration. An explicit root compartment targets resources directly in the root.
- Verify access against the effective signer, Service, and scope. A successful read establishes access for that check at that time.
- Keep signing identity and resource tenancy distinct in the model. Initially they use the same tenancy. A future delegated connection can name a different resource tenancy explicitly and verify each Service under OCI's [cross-tenancy policies](https://docs.oracle.com/en-us/iaas/Content/Identity/policieshow/iam-cross-domain.htm).
