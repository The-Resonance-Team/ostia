-- 0006_expand_r2_grants.sql
-- Native R2 grant records for Wave 3.3.
--
-- Additive only: the existing key table gains the grant's issuer, scope owner,
-- key version, one-time handoff marker, rotation links and revoke evidence.
-- The secret is still never stored: handoff_at records that the one-time
-- response happened, nothing about the secret itself. A pending token intent
-- lets an interrupted rotation find and revoke the token it may have created.

ALTER TABLE cloudflare_r2_keys
  ADD COLUMN issuer text NOT NULL DEFAULT 'cloudflare'
    CHECK (issuer IN ('cloudflare')),
  ADD COLUMN key_version integer NOT NULL DEFAULT 1 CHECK (key_version > 0),
  ADD COLUMN actor_kind text,
  ADD COLUMN actor_id text,
  ADD COLUMN handoff_at timestamptz,
  ADD COLUMN rotated_from uuid REFERENCES cloudflare_r2_keys (id) ON DELETE SET NULL,
  ADD COLUMN superseded_by uuid REFERENCES cloudflare_r2_keys (id) ON DELETE SET NULL,
  ADD COLUMN rotate_requested_at timestamptz,
  ADD COLUMN revoke_requested_at timestamptz,
  ADD COLUMN revoke_confirmed_at timestamptz,
  ADD COLUMN pending_token jsonb;

-- A token id is unique per Cloudflare account; the Workspace scope is what a
-- compensation query has, so index that pair.
CREATE INDEX cloudflare_r2_keys_token
  ON cloudflare_r2_keys (workspace_id, access_key_id);

-- Down (run by hand or by a later contract step, never by the forward job):
--   DROP INDEX cloudflare_r2_keys_token;
--   ALTER TABLE cloudflare_r2_keys
--     DROP COLUMN pending_token,
--     DROP COLUMN revoke_confirmed_at,
--     DROP COLUMN revoke_requested_at,
--     DROP COLUMN rotate_requested_at,
--     DROP COLUMN superseded_by,
--     DROP COLUMN rotated_from,
--     DROP COLUMN handoff_at,
--     DROP COLUMN actor_id,
--     DROP COLUMN actor_kind,
--     DROP COLUMN key_version,
--     DROP COLUMN issuer;
