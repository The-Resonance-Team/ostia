# infra

Hosting, network and deployment configuration.

Wave 1.2 declares the staging and production environments in
`environments/environments.json` with fake example values. ADR 0019 selects
containers on one managed platform (Fly.io Machines) with managed PostgreSQL
(ADR 0020) in Singapore (ADR 0021). The deploy adapter lands at
`<environment>/deploy.sh` when the platform resources are provisioned.
The Hub OCI, MySQL, Tunnel and Vercel configuration is inventoried in
`docs/migration/wave0/03-external-baseline.md`; it is not copied here.

Never commit credentials, private hostnames or Terraform state. Use
`.env.example`-style placeholders and fake values in tests.
