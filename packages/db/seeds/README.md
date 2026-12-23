# packages/db/seeds

Development and test seed data. Seeds are plain SQL applied after the
migrations; they are idempotent and contain obviously fake values only.

- `0001_two_workspaces.sql` - two Workspaces (`alpha`, `beta`) on
  `alpha.ostia.test` and `beta.ostia.test` with one owner each. The
  integration tests load it to prove that two Workspaces keep their data
  entirely separate.

Never put a real credential or customer value in a seed.
