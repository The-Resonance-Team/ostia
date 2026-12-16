# Issue direct and gateway access keys through separate trust boundaries

The Control center offers provider-issued keys for services with native resource-scoped credentials and Control-issued gateway keys for operations exposed through its own API. Each type uses its issuer for authorization and revocation. Gateway keys authorize only explicitly registered operations and routing scopes, so sharing an application key cannot grant administrative authority or access to another provider account.
