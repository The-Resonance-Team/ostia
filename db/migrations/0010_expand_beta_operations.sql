-- 0010_expand_beta_operations.sql
-- Wave 8.3: beta admission, abuse limits, account export and deletion retention.
--
-- Additive only (expand): the previous app version keeps running against this
-- schema. Tenant tables carry workspace_id, force row-level security and are
-- only reachable inside a transaction that set app.workspace_id (ADR 0020).
-- beta_invites is a pre-tenant table (an invite exists before a Workspace), so
-- it holds no tenant rows and no policy, like workspace_domains.

-- One invite per email, hashed like every other bearer secret. The token is
-- shown once when the invite is created; a row only keeps its SHA-256.
CREATE TABLE beta_invites (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  role text NOT NULL DEFAULT 'owner'
    CHECK (role IN ('owner', 'admin', 'member')),
  token_hash text NOT NULL UNIQUE,
  invited_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_workspace_id uuid REFERENCES workspaces (id) ON DELETE SET NULL,
  revoked_at timestamptz,
  CONSTRAINT beta_invites_expiry CHECK (expires_at > created_at)
);
-- At most one live invite per address; an accepted or revoked row stops
-- blocking a later invite.
CREATE UNIQUE INDEX beta_invites_live_email
  ON beta_invites (lower(email))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- A requested deletion marks the Workspace immediately (host routing and
-- sign-in stop) but keeps its data until the retention window ends, so the
-- owner can export or cancel. The purge is a hard delete of the Workspace row;
-- every tenant table references it ON DELETE CASCADE.
ALTER TABLE workspaces ADD COLUMN deleted_at timestamptz;
ALTER TABLE workspaces ADD COLUMN purge_after timestamptz;

CREATE TABLE workspace_deletions (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES users (id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  purge_after timestamptz NOT NULL,
  cancelled_at timestamptz,
  completed_at timestamptz,
  reason text
);

-- The export document is generated once and kept until its TTL: the owner
-- downloads it from the API, and an expired row is refused. It never holds
-- Credential values - only their address and version.
CREATE TABLE workspace_exports (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES users (id),
  format text NOT NULL DEFAULT 'json' CHECK (format IN ('json')),
  document jsonb NOT NULL,
  bytes integer NOT NULL CHECK (bytes >= 0),
  checksum text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT workspace_exports_expiry CHECK (expires_at > created_at)
);
CREATE INDEX workspace_exports_workspace ON workspace_exports (workspace_id, created_at DESC);

-- Abuse limits: one row per subject, operation and fixed window. The guarded
-- upsert in AbuseLimiter is the only writer; a stale window is simply a new
-- row, and old rows are pruned by the same statement.
CREATE TABLE abuse_limit_counters (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  subject_kind text NOT NULL CHECK (subject_kind IN ('user', 'workspace')),
  subject_id text NOT NULL,
  operation text NOT NULL,
  window_start timestamptz NOT NULL,
  window_seconds integer NOT NULL CHECK (window_seconds > 0),
  count integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, subject_kind, subject_id, operation, window_start)
);

ALTER TABLE workspace_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_deletions FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON workspace_deletions
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE workspace_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON workspace_exports
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE abuse_limit_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE abuse_limit_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON abuse_limit_counters
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
