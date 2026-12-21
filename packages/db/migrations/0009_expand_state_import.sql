-- 0009_expand_state_import.sql
-- Wave 7.2: durable bookkeeping for importing the hosted Control snapshot.
--
-- The importer is resumable and idempotent: every source record it touches is
-- recorded in import_ledger under its source unit and stable source key, so a
-- second run (or a resumed partial run) skips what is already applied instead
-- of duplicating it. Records the mapping cannot place with confidence go to
-- import_review_queue; records whose bytes do not verify go to
-- import_quarantine. account_identities preserves the stable external Account
-- ID from the source while the Credential address uses the Account label.
--
-- This is the expand step: additive tables only, so the previous app version
-- keeps working against this schema.

-- One import attempt per (Workspace, snapshot content checksum). The manifest
-- is stored whole for evidence, and checkpoint is the unit-level resume state.
CREATE TABLE import_runs (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  snapshot_checksum text NOT NULL,
  owner text NOT NULL,
  format_version integer NOT NULL,
  manifest jsonb NOT NULL,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'failed')),
  checkpoint jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT import_runs_snapshot_unique UNIQUE (workspace_id, snapshot_checksum)
);

-- One source record and its disposition. The primary key is the idempotency
-- key: a retried record finds its earlier outcome instead of writing twice.
-- content_digest is the SHA-256 of the source record, so a changed source row
-- under the same key is a conflict, not a silent overwrite.
CREATE TABLE import_ledger (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  source_unit text NOT NULL,
  source_key text NOT NULL,
  content_digest text NOT NULL,
  disposition text NOT NULL CHECK (
    disposition IN ('kept', 'mapped', 'dropped', 'review', 'reconnect', 'quarantined')
  ),
  target_kind text,
  target_id text,
  reason text,
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, source_unit, source_key)
);
CREATE INDEX import_ledger_disposition ON import_ledger (workspace_id, disposition);

-- A mapping the importer refuses to guess: a legacy default Account, an
-- Account label collision, an unmapped record collection, a Credential that
-- needs reconnecting. candidate holds the proposed mapping only - nothing in
-- the target is granted from here.
CREATE TABLE import_review_queue (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  source_unit text NOT NULL,
  source_key text NOT NULL,
  reason text NOT NULL,
  candidate jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'resolved', 'rejected')),
  resolution jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT import_review_queue_item_unique
    UNIQUE (workspace_id, source_unit, source_key, reason)
);

-- Bytes that failed verification: a partition checksum mismatch, an unparsable
-- row, a snapshot whose manifest no longer matches its bundle. The detail keeps
-- checksums and counts, never the unverified payload.
CREATE TABLE import_quarantine (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  source_unit text NOT NULL,
  source_key text NOT NULL DEFAULT '',
  reason text NOT NULL,
  expected_checksum text,
  actual_checksum text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT import_quarantine_item_unique
    UNIQUE (workspace_id, source_unit, source_key, reason)
);

-- The stable identity binding: a source Account ID keeps naming the same
-- target Account even when its label changes, and two labels can never claim
-- one source ID.
CREATE TABLE account_identities (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  provider text NOT NULL,
  account text NOT NULL,
  external_id text NOT NULL,
  source text NOT NULL DEFAULT 'hub-control',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, provider, account),
  CONSTRAINT account_identities_external_unique UNIQUE (workspace_id, provider, external_id)
);

ALTER TABLE import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON import_runs
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE import_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON import_ledger
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE import_review_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_review_queue FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON import_review_queue
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE import_quarantine ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_quarantine FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON import_quarantine
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE account_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON account_identities
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

-- Down (run by hand or by a later contract step, never by the forward job):
--   DROP TABLE account_identities;
--   DROP TABLE import_quarantine;
--   DROP TABLE import_review_queue;
--   DROP TABLE import_ledger;
--   DROP TABLE import_runs;
