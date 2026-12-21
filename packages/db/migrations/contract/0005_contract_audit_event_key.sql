-- 0005_contract_audit_event_key.sql
-- Contract step for 0004_expand_wave2_invariants.sql.
--
-- Runs in a later release, once the new app version is the only writer and the
-- rollback window has closed. After this, an insert that does not name an
-- event_key fails: that is the old app shape, and rollback past this point is
-- no longer possible. The expand step is the rollback-safe point.

ALTER TABLE audit_events ALTER COLUMN event_key SET NOT NULL;
ALTER TABLE audit_events ALTER COLUMN event_key DROP DEFAULT;
