-- Who may open a project's previews, in three layers:
--   members: everyone in the organization, or only owners/admins plus chosen groups
--   guests:  share links that expire (for people outside the organization); revocable
--   agents:  named access tokens that expire, sent as a header; revocable (the server's gate refreshes a revocation list)

CREATE TABLE org_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);
-- Group membership only counts while the person is still a member of the organization (checked at every use).
CREATE TABLE org_group_members (
  group_id    uuid NOT NULL REFERENCES org_groups(id) ON DELETE CASCADE,
  user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);

ALTER TABLE projects ADD COLUMN preview_members text NOT NULL DEFAULT 'all' CHECK (preview_members IN ('all', 'groups'));
CREATE TABLE project_preview_groups (
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  group_id    uuid NOT NULL REFERENCES org_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, group_id)
);

-- env '' = every preview of the project; otherwise one environment (e.g. pr-42). Only the token's hash is kept.
CREATE TABLE guest_links (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label         text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  env           text NOT NULL DEFAULT '' CHECK (env = '' OR env ~ '^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$'),
  token_hash    text UNIQUE NOT NULL,
  expires_at    timestamptz NOT NULL,
  created_by    bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz,
  last_used_at  timestamptz
);

-- The token itself is a pass signed by the control plane (never stored); jti identifies it for revocation.
-- A deleted project's tokens stay listed (project_id NULL) until they expire, so servers keep refusing them.
CREATE TABLE agent_tokens (
  jti         uuid PRIMARY KEY,
  server_id   uuid NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  project_id  uuid REFERENCES projects(id) ON DELETE SET NULL,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  env         text NOT NULL DEFAULT '' CHECK (env = '' OR env ~ '^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$'),
  expires_at  timestamptz NOT NULL,
  created_by  bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);
CREATE INDEX agent_tokens_server ON agent_tokens (server_id) WHERE revoked_at IS NOT NULL OR project_id IS NULL;
