-- Control plane schema. Applied in order by scripts/migrate.mjs; each file runs once, in one transaction.

-- People sign in with GitHub. github_id is the stable identity (logins can be renamed).
CREATE TABLE users (
  id          bigserial PRIMARY KEY,
  github_id   bigint UNIQUE NOT NULL,
  login       text NOT NULL,
  name        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- A server runs one agent. The agent authenticates with a random key; only its SHA-256 is stored.
CREATE TABLE servers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           text NOT NULL,
  agent_key_hash text UNIQUE,
  agent_version  text,
  last_seen_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);

-- One-time enrollment tokens (shown once in the dashboard, valid 1 hour). Only the hash is stored.
CREATE TABLE enroll_tokens (
  token_hash  text PRIMARY KEY,
  server_id   uuid NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

-- A project binds a GitHub repo to a server. The id is not secret: the repo's workflow sends it, and the
-- request is only accepted when GitHub's OIDC token proves it comes from that exact repo. Several users may
-- register the same repo; only the one whose id the repo's own workflow uses ever receives its deploys.
CREATE TABLE projects (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  server_id    uuid NOT NULL REFERENCES servers(id) ON DELETE RESTRICT,
  app          text NOT NULL,
  repo         text NOT NULL,           -- owner/name, compared case-insensitively
  envs         text NOT NULL DEFAULT 'preview,develop,staging,prod',
  prod_branch  text NOT NULL DEFAULT 'main',
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (server_id, app)
);

CREATE TYPE job_status AS ENUM ('queued', 'running', 'succeeded', 'failed');

CREATE TABLE jobs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  server_id    uuid NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  action       text NOT NULL CHECK (action IN ('deploy', 'destroy')),
  env          text NOT NULL,
  tag          text NOT NULL DEFAULT '',
  branch       text NOT NULL DEFAULT '',
  commit_sha   text NOT NULL DEFAULT '',
  bundle       text,                    -- base64 tar.gz of .infradeploy; cleared once the agent has it
  status       job_status NOT NULL DEFAULT 'queued',
  output       text NOT NULL DEFAULT '',
  url          text NOT NULL DEFAULT '',
  urls         text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now(),
  claimed_at   timestamptz,
  finished_at  timestamptz
);
CREATE INDEX jobs_queue ON jobs (server_id, created_at) WHERE status = 'queued';
CREATE INDEX jobs_project ON jobs (project_id, created_at DESC);

-- Who did what: deploy requests, enrollments, project changes. Never holds secrets.
CREATE TABLE audit (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor       text NOT NULL,            -- 'user:<login>', 'repo:<owner/name>', 'agent:<server>'
  action      text NOT NULL,
  detail      text NOT NULL DEFAULT ''
);
