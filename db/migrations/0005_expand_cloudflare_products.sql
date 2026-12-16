-- 0005_expand_cloudflare_products.sql
-- R2 access-key records and new-bucket provisioning Runs for Wave 3.2.
--
-- Additive only: two new Workspace-scoped tables with row-level security, so
-- the previous app version keeps running unchanged. The issued key's secret is
-- never stored; the record keeps the provider token id that a revoke deletes.
-- A Run stores its write-ahead steps and token intent so an interrupted
-- provision can be reconciled instead of leaking a bucket or a token.

CREATE TABLE cloudflare_r2_keys (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  account text NOT NULL,
  account_id text NOT NULL,
  bucket text NOT NULL,
  jurisdiction text NOT NULL CHECK (jurisdiction IN ('default', 'eu', 'us', 'fedramp')),
  permission text NOT NULL CHECK (permission IN ('read', 'read-write')),
  label text NOT NULL,
  expires_at timestamptz NOT NULL,
  access_key_id text NOT NULL,
  endpoint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revocation text CHECK (revocation IN ('pending-provider', 'failed-provider'))
);
CREATE INDEX cloudflare_r2_keys_workspace ON cloudflare_r2_keys (workspace_id, created_at DESC);

CREATE TABLE cloudflare_r2_runs (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  fingerprint text NOT NULL,
  status text NOT NULL CHECK (
    status IN ('running', 'completed', 'compensating', 'compensated', 'unresolved', 'failed')
  ),
  account text NOT NULL,
  account_id text NOT NULL,
  bucket text NOT NULL,
  jurisdiction text NOT NULL CHECK (jurisdiction IN ('default', 'eu', 'us', 'fedramp')),
  permission text NOT NULL CHECK (permission IN ('read', 'read-write')),
  label text NOT NULL,
  expires_at timestamptz NOT NULL,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  bucket_created boolean NOT NULL DEFAULT false,
  key_id uuid,
  token_id text,
  pending_token jsonb,
  error text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cloudflare_r2_runs_idempotent UNIQUE (workspace_id, fingerprint)
);
CREATE INDEX cloudflare_r2_runs_workspace ON cloudflare_r2_runs (workspace_id, created_at DESC);

ALTER TABLE cloudflare_r2_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE cloudflare_r2_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON cloudflare_r2_keys
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE cloudflare_r2_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE cloudflare_r2_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON cloudflare_r2_runs
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

-- Down (run by hand or by a later contract step, never by the forward job):
--   ALTER TABLE cloudflare_r2_runs NO FORCE ROW LEVEL SECURITY;
--   ALTER TABLE cloudflare_r2_keys NO FORCE ROW LEVEL SECURITY;
--   DROP TABLE cloudflare_r2_runs;
--   DROP TABLE cloudflare_r2_keys;
