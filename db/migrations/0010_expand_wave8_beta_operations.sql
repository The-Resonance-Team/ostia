-- 0010_expand_wave8_beta_operations.sql
-- Wave 8.3: beta admission, abuse limits, account export and deletion retention.
--
-- Additive only (expand): the previous app version keeps running against this
-- schema. Tenant tables carry workspace_id, force row-level security and are
-- only reachable inside a transaction that set app.workspace_id (ADR 0020).
-- Platform security tables (beta invites, abuse counters, deletion evidence)
-- are not tenant content: like identity_sessions they hold opaque identifiers
-- and hashes, so they have no workspace policy. workspace_exports is tenant
-- content and is isolated like every other tenant table.

-- One live invite per email, stored as a SHA-256 hash like every bearer
-- secret. The token is shown once at creation; a row never keeps it.
CREATE TABLE beta_invites (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  role text NOT NULL DEFAULT 'owner'
    CHECK (role IN ('owner', 'admin', 'member')),
  token_hash text NOT NULL UNIQUE,
  invited_by text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by uuid REFERENCES users (id) ON DELETE SET NULL,
  accepted_workspace_id uuid REFERENCES workspaces (id) ON DELETE SET NULL,
  revoked_at timestamptz,
  CONSTRAINT beta_invites_expiry CHECK (expires_at > created_at)
);
-- An accepted or revoked row stops blocking a later invite for the address.
CREATE UNIQUE INDEX beta_invites_live_email
  ON beta_invites (lower(email))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX beta_invites_created ON beta_invites (created_at DESC);

-- A sign-in that started from an invite keeps that invite for the callback,
-- so acceptance happens on the exact invite the link named.
ALTER TABLE identity_sessions
  ADD COLUMN invite_id uuid REFERENCES beta_invites (id) ON DELETE SET NULL;

-- Account deletion is a two-phase retention: the request stops routing and
-- sign-in immediately, the data stays for the retention window (an operator
-- can restore it), and a purge hard-deletes it afterwards.
ALTER TABLE users ADD COLUMN deleted_at timestamptz;
ALTER TABLE users ADD COLUMN purge_after timestamptz;
CREATE INDEX users_pending_purge ON users (purge_after) WHERE deleted_at IS NOT NULL;

ALTER TABLE workspaces ADD COLUMN deleted_at timestamptz;
ALTER TABLE workspaces ADD COLUMN purge_after timestamptz;
CREATE INDEX workspaces_pending_purge ON workspaces (purge_after) WHERE deleted_at IS NOT NULL;

-- Deletion requests outlive the rows they delete: hashes only, never an
-- address or a Workspace name, so the evidence can be kept after purge.
CREATE TABLE account_deletions (
  id uuid PRIMARY KEY,
  user_hash text NOT NULL,
  email_hash text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  purge_after timestamptz NOT NULL,
  workspaces_marked integer NOT NULL DEFAULT 0,
  workspaces_kept integer NOT NULL DEFAULT 0,
  purged_at timestamptz,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX account_deletions_pending ON account_deletions (purge_after) WHERE purged_at IS NULL;

-- A generated export is kept until its TTL and then refused: the owner asks
-- once and downloads the same document. It holds Credential metadata and
-- audit history, never a Credential value. The document is stored as the exact
-- serialized text so its SHA-256 checksum can be verified against a download;
-- jsonb would reorder keys and break that promise.
CREATE TABLE workspace_exports (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  document text NOT NULL,
  bytes integer NOT NULL CHECK (bytes >= 0),
  checksum text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT workspace_exports_expiry CHECK (expires_at > created_at)
);
CREATE INDEX workspace_exports_workspace ON workspace_exports (workspace_id, created_at DESC);
CREATE INDEX workspace_exports_expiry ON workspace_exports (expires_at);

-- Abuse limits: one row per subject, operation and fixed window. The guarded
-- upsert in AbuseLimiter is the only writer; an expired row is pruned by the
-- purge and never read (the window key is part of the primary key).
CREATE TABLE abuse_limit_counters (
  subject_kind text NOT NULL CHECK (subject_kind IN ('user', 'workspace')),
  subject_id text NOT NULL,
  operation text NOT NULL,
  window_start timestamptz NOT NULL,
  window_seconds integer NOT NULL CHECK (window_seconds > 0),
  count integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subject_kind, subject_id, operation, window_start)
);
CREATE INDEX abuse_limit_counters_window ON abuse_limit_counters (window_start);

ALTER TABLE workspace_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON workspace_exports
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
