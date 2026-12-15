-- Redacted Wave 0.4 fixture: hosted Control D1 schema.
-- Source: xirothedev/hub@c73fb6313f0037290c0f4356d7d383545aa036d6 control/state/migrations/*.sql (7 migrations).
-- Redaction: schema only; no data. Rows live in rows.json with synthetic values.

CREATE TABLE access_keys (
  id TEXT PRIMARY KEY,
  digest TEXT UNIQUE,
  record TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE TABLE collector_runs (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_attempt_at TEXT,
  last_success_at TEXT,
  last_error_at TEXT,
  last_error TEXT
);
CREATE TABLE control_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL, subject TEXT NOT NULL, before_value TEXT, after_value TEXT,
  actor TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE control_records (
  collection TEXT NOT NULL,
  key TEXT NOT NULL,
  version INTEGER NOT NULL,
  value TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  PRIMARY KEY (collection, key)
) WITHOUT ROWID;
CREATE TABLE "credentials" (
  provider TEXT NOT NULL, account_id TEXT NOT NULL, capability TEXT NOT NULL,
  field TEXT NOT NULL, ciphertext TEXT NOT NULL,
  PRIMARY KEY (provider, account_id, capability, field)
) WITHOUT ROWID;
CREATE TABLE "exhausted_quotas" (
  provider TEXT NOT NULL, account_id TEXT NOT NULL, capability TEXT NOT NULL, until INTEGER NOT NULL,
  PRIMARY KEY (provider, account_id, capability)
) WITHOUT ROWID;
CREATE TABLE health_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  component TEXT NOT NULL, status TEXT NOT NULL, summary TEXT NOT NULL, checked_at TEXT NOT NULL
);
CREATE TABLE provider_accounts (
  provider TEXT NOT NULL,
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  note TEXT,
  email TEXT,
  PRIMARY KEY (provider, id),
  UNIQUE (provider, label)
) WITHOUT ROWID;
CREATE TABLE "quota_counts" (
  provider TEXT NOT NULL, account_id TEXT NOT NULL, capability TEXT NOT NULL,
  window_start INTEGER NOT NULL, used INTEGER NOT NULL CHECK (used > 0),
  PRIMARY KEY (provider, account_id, capability)
) WITHOUT ROWID;
CREATE TABLE quota_limit_baseline (
  subject TEXT PRIMARY KEY, quota_limit TEXT
) WITHOUT ROWID;
CREATE TABLE quota_observations (
  provider TEXT NOT NULL, account TEXT NOT NULL, capability TEXT NOT NULL,
  bucket TEXT NOT NULL, observed_at TEXT NOT NULL, headroom REAL, used INTEGER, quota_limit INTEGER, measurement TEXT,
  PRIMARY KEY (provider, account, capability, bucket)
) WITHOUT ROWID;
CREATE TABLE quota_window (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  started_at INTEGER NOT NULL
);
CREATE TABLE routing_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT,
  capability TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('pinned', 'highest-headroom', 'fallback')),
  headroom_percent REAL,
  outcome TEXT NOT NULL CHECK (outcome IN ('sent', 'failed')),
  detail TEXT,
  created_at TEXT NOT NULL
, account TEXT, request_id TEXT, operation TEXT, final INTEGER NOT NULL DEFAULT 1);
CREATE TABLE "routing_state" (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pin TEXT,
  rotation INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX health_observations_component ON health_observations (component, id);
CREATE INDEX routing_decisions_request ON routing_decisions (request_id, id);
CREATE INDEX routing_decisions_time ON routing_decisions (created_at);
