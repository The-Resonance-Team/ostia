# infra

Hosting, network and deployment configuration.

Wave 1.2 declares the staging and production environments in
`environments/environments.json` with fake example values; the Wave 1.3 spike
decides the hosting platform and region before any real infrastructure is
created. The deploy adapter lands at `<environment>/deploy.sh` after that ADR.
The Hub OCI, MySQL, Tunnel and Vercel configuration is inventoried in
`docs/migration/wave0/03-external-baseline.md`; it is not copied here.

Never commit credentials, private hostnames or Terraform state. Use
`.env.example`-style placeholders and fake values in tests.
