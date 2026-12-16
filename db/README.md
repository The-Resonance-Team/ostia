# db

Database migrations and import tooling for the hosted state.

Wave 1.1 does not port the Hub D1 migrations: the Wave 0.1 manifest marks every
`control/state/migrations/*` and the state test harness as `archive`, and
`control/state/wrangler.json` as `retire`. They stay in Hub as reference only.

The PostgreSQL schema for the managed SaaS, the import from the hosted D1
snapshot and the expand/contract migration procedure land in Waves 2 and 7. The
redacted source fixtures are already in `fixtures/migration/wave0/hosted-d1/`.
