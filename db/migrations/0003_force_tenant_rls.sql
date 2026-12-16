-- 0003_force_tenant_rls.sql
-- Make the tenant policies apply to the table owner as well.
--
-- The deploy runs the migration job and the API with the same DATABASE_URL, so
-- the serving role may own the tenant tables. Without FORCE, PostgreSQL lets
-- an owner bypass row-level security and the isolation policy would silently
-- not apply (ADR 0020). Superusers and roles with BYPASSRLS still bypass it by
-- PostgreSQL's own rules; the design is defense in depth behind the
-- application filter either way.
--
-- Additive and reversible: the down statements at the end of the file turn
-- FORCE off again without touching any row.

ALTER TABLE workspace_memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE auth_handoff_codes FORCE ROW LEVEL SECURITY;
ALTER TABLE sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE gateway_keys FORCE ROW LEVEL SECURITY;
ALTER TABLE mcp_oauth_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
ALTER TABLE credentials FORCE ROW LEVEL SECURITY;

-- Down (run by hand or by the future contract step, never by the forward job):
--   ALTER TABLE workspace_memberships NO FORCE ROW LEVEL SECURITY;
--   ALTER TABLE auth_handoff_codes NO FORCE ROW LEVEL SECURITY;
--   ALTER TABLE sessions NO FORCE ROW LEVEL SECURITY;
--   ALTER TABLE gateway_keys NO FORCE ROW LEVEL SECURITY;
--   ALTER TABLE mcp_oauth_grants NO FORCE ROW LEVEL SECURITY;
--   ALTER TABLE audit_events NO FORCE ROW LEVEL SECURITY;
--   ALTER TABLE credentials NO FORCE ROW LEVEL SECURITY;
