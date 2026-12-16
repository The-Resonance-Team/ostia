-- 0002_credential_store.sql
-- Envelope-encrypted Credential store.
--
-- A row holds ciphertext only: the data key that encrypted the value is
-- itself wrapped by a key-encryption key that never leaves the KMS/keyring.
-- key_version names the wrapping key; the authenticated context (Workspace,
-- credential address, row version) is bound into both layers, so moving a
-- ciphertext to another row or Workspace fails authentication.

CREATE TABLE credentials (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  provider text NOT NULL,
  account text NOT NULL,
  capability text NOT NULL,
  field text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  key_version text NOT NULL,
  wrapped_dek bytea NOT NULL,
  nonce bytea NOT NULL,
  auth_tag bytea NOT NULL,
  ciphertext bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credentials_address_unique
    UNIQUE (workspace_id, provider, account, capability, field)
);
CREATE INDEX credentials_workspace ON credentials (workspace_id);

ALTER TABLE credentials ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON credentials
  USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
