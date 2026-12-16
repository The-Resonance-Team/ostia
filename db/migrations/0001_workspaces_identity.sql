-- 0001_workspaces_identity.sql
-- Workspace ownership, host routing, operator sessions and the three principal kinds.
--
-- Every tenant-scoped table carries workspace_id and has row-level security
-- enabled: the application connects as a non-owner role and sets
-- app.workspace_id with SET LOCAL inside each transaction (ADR 0020). The
-- policies are defense in depth behind the application filter, never a
-- replacement for it.

CREATE TABLE workspaces (
  id uuid PRIMARY KEY,
  slug text NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspaces_slug_is_dns_label CHECK (
    slug ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$'
  )
);
CREATE UNIQUE INDEX workspaces_slug_unique ON workspaces (slug);

CREATE TABLE users (
  id uuid PRIMARY KEY,
  identity_issuer text NOT NULL,
  identity_subject text NOT NULL,
  email text NOT NULL,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_identity_unique UNIQUE (identity_issuer, identity_subject)
);
CREATE UNIQUE INDEX users_email_unique ON users (lower(email));

CREATE TABLE workspace_memberships (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_memberships_user ON workspace_memberships (user_id);

-- The host routing table: one row per hostname a Workspace answers on.
-- It is deliberately not tenant-scoped at read time - resolving host to
-- Workspace is the step that establishes the tenant context - so it carries
-- only public routing data (host, workspace id, kind).
CREATE TABLE workspace_domains (
  host text PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('subdomain', 'custom')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workspace_domains_workspace ON workspace_domains (workspace_id);

-- Apex identity sessions: established by the identity provider on the apex
-- host, consumed once by the callback that hands a code to the tenant host.
CREATE TABLE identity_sessions (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  state_hash text NOT NULL,
  return_to text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

-- Single-use, short-lived handoff from the apex callback to one tenant host,
-- bound to the identity session that started the sign-in.
CREATE TABLE auth_handoff_codes (
  code_hash text PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  host text NOT NULL,
  identity_session_id uuid NOT NULL REFERENCES identity_sessions (id) ON DELETE CASCADE,
  return_path text NOT NULL DEFAULT '/',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

-- Host-scoped operator sessions: one row is valid for exactly one host and
-- one Workspace. The cookie is host-only, so a browser never sends it to
-- another tenant; the workspace_id match is the second check (ADR 0022).
CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  host text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX sessions_workspace ON sessions (workspace_id);

-- Principal kind 2: gateway keys for machine clients (the API gateway).
CREATE TABLE gateway_keys (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  key_hash text NOT NULL UNIQUE,
  label text NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

-- Principal kind 3: MCP OAuth grants presented as bearer tokens.
CREATE TABLE mcp_oauth_grants (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  client_id text NOT NULL,
  subject text NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

-- Audit trail for Workspace-scoped actions. Metadata is redacted before it is
-- written: it may name a credential address but never a secret value.
CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  actor_kind text NOT NULL CHECK (
    actor_kind IN ('operator_user', 'gateway_key', 'mcp_oauth', 'system')
  ),
  actor_id text NOT NULL,
  action text NOT NULL,
  subject text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_workspace_created ON audit_events (workspace_id, created_at DESC);

-- Row-level security: a tenant row is visible and writable only when the
-- transaction set app.workspace_id to its Workspace. With no context the
-- setting is NULL and every policy denies.
ALTER TABLE workspace_memberships ENABLE ROW LEVEL SECURITY;
-- A user may read their own membership rows across Workspaces (onboarding and
-- the workspace list) by setting app.user_id; writes still need the Workspace
-- context, so setting user_id can never grant a membership.
CREATE POLICY workspace_isolation ON workspace_memberships
  USING (
    workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    OR user_id = nullif(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE auth_handoff_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON auth_handoff_codes
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON sessions
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE gateway_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON gateway_keys
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE mcp_oauth_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON mcp_oauth_grants
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON audit_events
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
