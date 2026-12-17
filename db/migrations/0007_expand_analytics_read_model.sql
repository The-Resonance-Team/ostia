-- 0007_expand_analytics_read_model.sql
-- Wave 5.4: the analytics/collector read model.
--
-- This is the expand step of an expand/contract migration: everything here is
-- additive, so the previous app version keeps working against this schema.
--
-- The dashboard reads Provider evidence, quota counters and the ledger that
-- 0004 already stores. This migration adds only what the read model cannot
-- derive: Workspace preferences (the routing pin), collector run history (so
-- "never ran" is different from "ran and failed") and a stable ordering key
-- for the routing trace.

-- Workspace-scoped preferences that are not Credentials, such as the global
-- routing pin. One row per name; the value is JSON so the shape stays with the
-- reader.
CREATE TABLE control_preferences (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  name text NOT NULL,
  value jsonb NOT NULL DEFAULT 'null'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, name)
);
ALTER TABLE control_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE control_preferences FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON control_preferences
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

-- Non-secret Account metadata the settings screens edit (note, email). An
-- Account can exist before it has any Credential field, and renaming moves
-- its Credential addresses in the same operation.
CREATE TABLE account_metadata (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  provider text NOT NULL,
  account text NOT NULL,
  note text,
  email text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, provider, account)
);
ALTER TABLE account_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_metadata FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON account_metadata
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

-- One row per collector attempt. A Provider collector records what it tried to
-- measure and whether it succeeded; the dashboard reads the last attempt, the
-- last success and the last error per scope. error is a redacted message, never
-- upstream response material.
CREATE TABLE collector_runs (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  provider text NOT NULL,
  capability text NOT NULL,
  account text NOT NULL,
  status text NOT NULL CHECK (status IN ('succeeded', 'failed')),
  started_at timestamptz NOT NULL,
  finished_at timestamptz NOT NULL,
  error text,
  CONSTRAINT collector_runs_finished CHECK (finished_at >= started_at)
);
CREATE INDEX collector_runs_recent
  ON collector_runs (workspace_id, started_at DESC);
CREATE INDEX collector_runs_scope
  ON collector_runs (workspace_id, provider, capability, account, started_at DESC);
ALTER TABLE collector_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE collector_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON collector_runs
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

-- The routing trace projects quota admissions. seq gives the projection a
-- stable numeric id the HTTP contract expects, and request_id groups the
-- admissions of one routed request without changing the attempt idempotency.
ALTER TABLE quota_admissions ADD COLUMN seq bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE quota_admissions ADD COLUMN request_id text;
CREATE INDEX quota_admissions_recent
  ON quota_admissions (workspace_id, seq DESC);
CREATE INDEX quota_admissions_request
  ON quota_admissions (workspace_id, request_id)
  WHERE request_id IS NOT NULL;


-- Account metadata the Credentials store does not keep: a display note and a
-- contact address per Provider Account. Credentials stay in their own table;
-- this is the label layer the settings screen edits.
CREATE TABLE account_metadata (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  provider text NOT NULL,
  account text NOT NULL,
  note text,
  email text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, provider, account)
);
ALTER TABLE account_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_metadata FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON account_metadata
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
