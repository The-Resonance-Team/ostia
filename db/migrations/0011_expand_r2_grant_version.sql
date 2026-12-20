-- 0011_expand_r2_grant_version.sql
-- Optimistic concurrency for the native R2 grant lifecycle.
--
-- Additive only: every lifecycle write carries the version it read, so two
-- interleaved transitions (a rotate and a revoke of the same grant) cannot
-- both apply a stale patch. The version is internal to the store; the grant
-- summary does not expose it.

ALTER TABLE cloudflare_r2_keys
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

-- Down (run by hand or by a later contract step, never by the forward job):
--   ALTER TABLE cloudflare_r2_keys DROP COLUMN version;
