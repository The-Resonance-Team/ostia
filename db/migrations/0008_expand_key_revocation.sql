-- 0008_expand_key_revocation.sql
-- Native key revocation tracking for Wave 6.3.
--
-- Additive only: a Flow key records who issued its live credential and how a
-- Provider-issued credential's revocation is progressing. Control can revoke
-- its record across issuers, but only the Provider confirms that the
-- credential is gone; a failed attempt keeps its error and a retry time.

ALTER TABLE flow_keys
  ADD COLUMN issuer text NOT NULL DEFAULT 'control'
    CHECK (issuer IN ('control', 'provider')),
  ADD COLUMN native_revocation text NOT NULL DEFAULT 'not-required'
    CHECK (native_revocation IN ('not-required', 'pending', 'confirmed', 'failed')),
  ADD COLUMN revocation_attempts integer NOT NULL DEFAULT 0
    CHECK (revocation_attempts >= 0),
  ADD COLUMN revocation_error text,
  ADD COLUMN revocation_retry_at timestamptz,
  ADD COLUMN revocation_confirmed_at timestamptz;

-- The retry worker scans the due revocations of one Workspace.
CREATE INDEX flow_keys_pending_revocation
  ON flow_keys (workspace_id, revocation_retry_at)
  WHERE native_revocation IN ('pending', 'failed');

-- Down (run by hand or by a later contract step, never by the forward job):
--   DROP INDEX flow_keys_pending_revocation;
--   ALTER TABLE flow_keys
--     DROP COLUMN revocation_confirmed_at,
--     DROP COLUMN revocation_retry_at,
--     DROP COLUMN revocation_error,
--     DROP COLUMN revocation_attempts,
--     DROP COLUMN native_revocation,
--     DROP COLUMN issuer;
