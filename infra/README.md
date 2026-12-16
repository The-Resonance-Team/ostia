# infra

Hosting, network and deployment configuration.

Wave 1.1 creates no infrastructure. The Wave 1.3 spike decides the hosting
platform and region, and Wave 1.2 creates the staging environment. The Hub OCI,
MySQL, Tunnel and Vercel configuration is inventoried in
`docs/migration/wave0/03-external-baseline.md`; it is not copied here.

Never commit credentials, private hostnames or Terraform state. Use
`.env.example`-style placeholders and fake values in tests.
