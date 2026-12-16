# Security

Ostia handles Provider credentials, access grants and tenant data. Report a
vulnerability privately to the maintainers instead of opening a public issue
with exploit details.

- Never commit secrets, tokens, customer data or real hostnames. The repository
  is public until Wave 10.
- Credentials are stored encrypted with a key version and authenticated
  context; logs, metrics and audit carry only safe metadata.
- Test fixtures use obviously fake secrets (`fixture` in every invented value).

The threat model and the disclosure channel are finalized during the beta
waves.
