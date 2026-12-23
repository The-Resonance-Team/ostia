-- 0012_expand_r2_token_intents.sql
-- Durable intents for direct R2 token writes.
--
-- A token POST can time out after Cloudflare already created the token. A Run
-- carries its intent in the Run record, but the direct issue path has none, so
-- it writes one here before the POST: an ambiguous failure marks it unresolved
-- and a reconcile finds the token by that exact intent and revokes it instead
-- of leaving an orphan. Only the policy identity needed to find the token is
-- stored; the token value is never written.

CREATE TABLE cloudflare_r2_token_intents (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  account text NOT NULL,
  account_id text NOT NULL,
  request jsonb NOT NULL,
  intent jsonb NOT NULL,
  actor_kind text NOT NULL,
  actor_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'unresolved')),
  error text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cloudflare_r2_token_intents_status
  ON cloudflare_r2_token_intents (workspace_id, status, created_at);

ALTER TABLE cloudflare_r2_token_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE cloudflare_r2_token_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON cloudflare_r2_token_intents
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

-- Down (run by hand or by a later contract step, never by the forward job):
--   DROP TABLE cloudflare_r2_token_intents;
