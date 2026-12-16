-- 0001_two_workspaces.sql
-- Two fake Workspaces on two subdomains, for isolation tests and local runs.
--
-- Test data only: the addresses use the reserved example.test domain and the
-- UUIDs are fixed so a test can assert exact isolation. The hosts use
-- ostia.test, the base domain the integration tests configure; a deployment
-- seeds its own Workspaces through onboarding instead.
-- Idempotent: every insert is ON CONFLICT DO NOTHING.

INSERT INTO workspaces (id, slug, name) VALUES
  ('11111111-1111-4111-8111-111111111111', 'alpha', 'Alpha Workspace'),
  ('22222222-2222-4222-8222-222222222222', 'beta', 'Beta Workspace')
ON CONFLICT DO NOTHING;

INSERT INTO users (id, identity_issuer, identity_subject, email, display_name) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'https://idp.ostia.test', 'alpha-user', 'seed-alpha@example.test', 'Alpha User'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'https://idp.ostia.test', 'beta-user', 'seed-beta@example.test', 'Beta User')
ON CONFLICT DO NOTHING;

INSERT INTO workspace_memberships (workspace_id, user_id, role) VALUES
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner'),
  ('22222222-2222-4222-8222-222222222222', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'owner')
ON CONFLICT DO NOTHING;

INSERT INTO workspace_domains (host, workspace_id, kind) VALUES
  ('alpha.ostia.test', '11111111-1111-4111-8111-111111111111', 'subdomain'),
  ('beta.ostia.test', '22222222-2222-4222-8222-222222222222', 'subdomain')
ON CONFLICT DO NOTHING;
