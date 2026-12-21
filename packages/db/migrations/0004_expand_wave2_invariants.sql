-- 0004_expand_wave2_invariants.sql
-- Wave 2.3: quota admission and ledger, Flow lifecycle, job leases, audit pipeline.
--
-- This is the expand step of an expand/contract migration: everything here is
-- additive. The previous app version keeps working against this schema; the
-- matching contract step lives in packages/db/migrations/contract/ and runs in a later
-- release, after the rollback window.
--
-- Tenant tables carry workspace_id, force row-level security and are only
-- reachable inside a transaction that set app.workspace_id (ADR 0020).
-- Global catalog tables (Flow catalog versions and definitions) have no
-- tenant rows and no policy.

-- The audit pipeline gives every event a stable key so a retried append is
-- one row. Expand: nullable with a generated default, backfilled, unique.
-- Contract: NOT NULL without a default (the new app always supplies a key).
ALTER TABLE audit_events ADD COLUMN event_key text;
ALTER TABLE audit_events
  ALTER COLUMN event_key SET DEFAULT ('audit:' || gen_random_uuid()::text);
UPDATE audit_events SET event_key = 'audit:' || id::text WHERE event_key IS NULL;
CREATE UNIQUE INDEX audit_events_event_key_unique ON audit_events (event_key);

-- Provider-measured quota evidence, one row per snapshot revision. The ledger
-- identity is Workspace + scope + metric + window; a snapshot never changes a
-- stored allowance rule, it only records what the Provider measured.
CREATE TABLE quota_snapshots (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  scope text NOT NULL,
  metric text NOT NULL,
  window_key text NOT NULL,
  window_spec jsonb NOT NULL,
  unit text NOT NULL,
  capacity bigint NOT NULL CHECK (capacity >= 0),
  used bigint NOT NULL CHECK (used >= 0),
  observed_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  source text NOT NULL,
  revision text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quota_snapshots_revision_unique
    UNIQUE (workspace_id, scope, metric, window_key, revision),
  CONSTRAINT quota_snapshots_freshness CHECK (expires_at > observed_at)
);
CREATE INDEX quota_snapshots_latest
  ON quota_snapshots (workspace_id, scope, metric, window_key, observed_at DESC);

-- One counter per ledger identity. used is confirmed consumption, reserved is
-- held by in-flight attempts. Admission is one guarded UPDATE over both.
CREATE TABLE quota_counters (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  scope text NOT NULL,
  metric text NOT NULL,
  window_key text NOT NULL,
  unit text NOT NULL,
  capacity bigint NOT NULL CHECK (capacity >= 0),
  used bigint NOT NULL DEFAULT 0 CHECK (used >= 0),
  reserved bigint NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  version bigint NOT NULL DEFAULT 0,
  last_snapshot_id uuid REFERENCES quota_snapshots (id),
  last_snapshot_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quota_counters_identity_unique UNIQUE (workspace_id, scope, metric, window_key)
);

-- One attempt holds at most one reservation; the unique attempt is what makes
-- a retried admission idempotent instead of a second hold.
CREATE TABLE quota_reservations (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  counter_id uuid NOT NULL REFERENCES quota_counters (id) ON DELETE CASCADE,
  attempt_id text NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'confirmed', 'released')),
  actual bigint CHECK (actual IS NULL OR actual >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  CONSTRAINT quota_reservations_attempt_unique UNIQUE (workspace_id, attempt_id)
);
CREATE INDEX quota_reservations_open
  ON quota_reservations (counter_id) WHERE status = 'reserved';

-- Append-only explanation of every counter movement.
CREATE TABLE quota_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  counter_id uuid NOT NULL REFERENCES quota_counters (id),
  reservation_id uuid REFERENCES quota_reservations (id),
  attempt_id text,
  kind text NOT NULL
    CHECK (kind IN ('reserve', 'confirm', 'release', 'ambiguous', 'reconcile')),
  delta_used bigint NOT NULL DEFAULT 0,
  delta_reserved bigint NOT NULL DEFAULT 0,
  remaining bigint NOT NULL,
  snapshot_id uuid REFERENCES quota_snapshots (id),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quota_ledger_workspace ON quota_ledger (workspace_id, id);

-- The ledger is append-only: a correction is a new entry, never an edit of
-- history. Row-level security alone still lets the owning Workspace update or
-- delete its rows, so a trigger refuses both (and TRUNCATE).
CREATE FUNCTION quota_ledger_reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'quota_ledger is append-only: % is not allowed', TG_OP;
END;
$$;
CREATE TRIGGER quota_ledger_append_only
  BEFORE UPDATE OR DELETE ON quota_ledger
  FOR EACH ROW EXECUTE FUNCTION quota_ledger_reject_mutation();
CREATE TRIGGER quota_ledger_no_truncate
  BEFORE TRUNCATE ON quota_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION quota_ledger_reject_mutation();

-- Why an admission was allowed or denied, kept even when it was denied.
CREATE TABLE quota_admissions (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  attempt_id text NOT NULL,
  scope text NOT NULL,
  metric text NOT NULL,
  window_key text NOT NULL,
  unit text NOT NULL,
  requested bigint NOT NULL CHECK (requested > 0),
  allowed boolean NOT NULL,
  reason text NOT NULL,
  pinned boolean NOT NULL DEFAULT false,
  snapshot_id uuid REFERENCES quota_snapshots (id),
  snapshot_observed_at timestamptz,
  snapshot_expires_at timestamptz,
  remaining_before bigint,
  remaining_after bigint,
  counter_version bigint,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quota_admissions_attempt_unique UNIQUE (workspace_id, attempt_id)
);

-- Global Flow catalog: one row per published revision, one active at a time.
CREATE TABLE flow_catalog_versions (
  version integer PRIMARY KEY CHECK (version > 0),
  source text NOT NULL,
  checksum text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'superseded')),
  published_by_kind text NOT NULL,
  published_by_id text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX flow_catalog_one_active
  ON flow_catalog_versions (status) WHERE status = 'active';

CREATE TABLE flow_definitions (
  flow_id text PRIMARY KEY,
  catalog_version integer NOT NULL REFERENCES flow_catalog_versions (version),
  state text NOT NULL DEFAULT 'disabled'
    CHECK (state IN ('enabled', 'disabled', 'retired')),
  state_version integer NOT NULL DEFAULT 0,
  reason text,
  reserved boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A retired (or explicitly reserved) Flow ID is never reusable.
CREATE TABLE flow_reserved_ids (
  flow_id text PRIMARY KEY,
  reason text NOT NULL,
  reserved_by_kind text NOT NULL,
  reserved_by_id text NOT NULL,
  reserved_at timestamptz NOT NULL DEFAULT now()
);

-- One transition row per real state change: the catalog's audit trail.
CREATE TABLE flow_transitions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flow_id text NOT NULL,
  catalog_version integer NOT NULL,
  from_state text NOT NULL,
  to_state text NOT NULL,
  state_version integer NOT NULL,
  actor_kind text NOT NULL,
  actor_id text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT flow_transitions_once UNIQUE (flow_id, state_version)
);

-- Flow keys are versioned per Workspace and Flow. A key is never deleted: it
-- expires, is revoked or is rotated into a successor.
CREATE TABLE flow_keys (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  flow_id text NOT NULL REFERENCES flow_definitions (flow_id),
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'revoked', 'rotated')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  rotated_to uuid,
  CONSTRAINT flow_keys_version_unique UNIQUE (workspace_id, flow_id, version)
);
CREATE INDEX flow_keys_workspace_flow ON flow_keys (workspace_id, flow_id);

-- Idempotency of grant/rotate/revoke: a retried request returns the recorded
-- result instead of issuing another key or a second audit record.
CREATE TABLE flow_key_operations (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('grant', 'rotate', 'revoke')),
  fingerprint text NOT NULL,
  key_id uuid NOT NULL REFERENCES flow_keys (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, idempotency_key)
);

-- Background jobs: one idempotency key per Workspace and kind, a fenced lease
-- while running, and an attempt number that a late completion must match.
CREATE TABLE jobs (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  kind text NOT NULL,
  idempotency_key text NOT NULL,
  fingerprint text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'dead')),
  actor_kind text NOT NULL
    CHECK (actor_kind IN ('operator_user', 'gateway_key', 'mcp_oauth', 'system')),
  actor_id text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_owner text,
  lease_expires_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT jobs_idempotency_unique UNIQUE (workspace_id, kind, idempotency_key)
);
CREATE INDEX jobs_claimable ON jobs (available_at, id)
  WHERE status IN ('queued', 'running');

-- Effects a handler has already applied. The runner inserts here before the
-- effect, so a reclaimed job skips an effect that outlived a crashed attempt.
CREATE TABLE job_effects (
  job_id uuid NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  effect_key text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, effect_key)
);

-- Audit delivery outbox: appended with the audit row, delivered at least once
-- by a leasing dispatcher, deduplicated by the sink on the event key.
CREATE TABLE audit_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  event_key text NOT NULL,
  payload jsonb NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  claimed_by text,
  claimed_until timestamptz,
  delivered_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_outbox_event_unique UNIQUE (workspace_id, event_key)
);
CREATE INDEX audit_outbox_pending ON audit_outbox (available_at)
  WHERE delivered_at IS NULL;

ALTER TABLE quota_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE quota_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON quota_snapshots
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE quota_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE quota_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON quota_counters
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE quota_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE quota_reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON quota_reservations
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE quota_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE quota_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON quota_ledger
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE quota_admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE quota_admissions FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON quota_admissions
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE flow_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE flow_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON flow_keys
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE flow_key_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE flow_key_operations FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON flow_key_operations
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON jobs
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

ALTER TABLE job_effects ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_effects FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON job_effects
  USING (
    EXISTS (
      SELECT 1 FROM jobs
       WHERE jobs.id = job_effects.job_id
         AND jobs.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM jobs
       WHERE jobs.id = job_effects.job_id
         AND jobs.workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
    )
  );

ALTER TABLE audit_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON audit_outbox
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

-- Contract step (packages/db/migrations/contract/0005_contract_audit_event_key.sql) is
-- deliberately not part of this forward migration: it runs after the new app
-- version is the only writer.
