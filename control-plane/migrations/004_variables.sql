-- Environment variables and secrets, managed in the dashboard.
--
-- Secrets are end-to-end encrypted: the browser seals each value to the PUBLIC key of the project's server (RSA-OAEP
-- wraps a one-off AES-256-GCM key; the project, scope and name are bound in as associated data). Only the agent on
-- that server holds the private key. This database, the control plane and its operators never see a secret value.
-- Plain variables (non-secret configuration) are stored as they are and shown in the dashboard.

ALTER TABLE servers ADD COLUMN enc_pubkey text;        -- PEM (SPKI) RSA public key, generated on the server
ALTER TABLE servers ADD COLUMN enc_key_id text;        -- first 16 hex of SHA-256 over the DER: names the key

CREATE TABLE project_vars (
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- common | preview | develop | staging | prod, optionally .<service> (same files the server's CLI uses)
  scope       text NOT NULL CHECK (scope ~ '^(common|preview|develop|staging|prod)(\.[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?)?$'),
  name        text NOT NULL CHECK (name ~ '^[A-Za-z_][A-Za-z0-9_]{0,127}$'),
  secret      boolean NOT NULL,
  value       text CHECK (value IS NULL OR (length(value) <= 8192 AND value !~ '[\n\r\x00]')),
  sealed      text CHECK (sealed IS NULL OR length(sealed) <= 16384),
  key_id      text,                                    -- the server key a secret was sealed to
  updated_by  bigint REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, scope, name),
  CHECK ((secret AND sealed IS NOT NULL AND key_id IS NOT NULL AND value IS NULL)
      OR (NOT secret AND value IS NOT NULL AND sealed IS NULL))
);

-- Bumped on every change; the server reports which version it last wrote, so the dashboard can show "pending".
ALTER TABLE projects ADD COLUMN vars_version integer NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN vars_applied integer NOT NULL DEFAULT 0;

-- New things the dashboard asks a server to do. sync-vars carries no values in this table: the agent receives the
-- project's current variables when it claims the job, so a queued job never holds stale or extra copies.
ALTER TABLE jobs DROP CONSTRAINT jobs_action_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_action_check CHECK (action IN ('deploy', 'destroy', 'redeploy', 'sync-vars'));
ALTER TABLE jobs ADD COLUMN requested_by text NOT NULL DEFAULT '';   -- 'repo:<owner/name>' or 'user:<login>'
ALTER TABLE jobs ADD COLUMN vars_version integer;                    -- sync-vars: the version it delivered
