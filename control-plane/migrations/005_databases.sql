-- Databases from the dashboard: per-environment operations (as `db` jobs) and where preview data comes from.

ALTER TABLE jobs DROP CONSTRAINT jobs_action_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_action_check CHECK (action IN ('deploy', 'destroy', 'redeploy', 'sync-vars', 'db'));
ALTER TABLE jobs ADD COLUMN params jsonb;     -- db jobs: {op, env, db, …}. Sealed values only, never plaintext secrets.
ALTER TABLE jobs ADD COLUMN result jsonb;     -- db info: names, sizes and states (the agent strips connection URLs)

-- Environment classes whose databases the server creates on deploy, on top of infra.yml's auto_create. Never prod.
ALTER TABLE projects ADD COLUMN auto_create text NOT NULL DEFAULT 'preview'
  CHECK (auto_create ~ '^((preview|develop|staging)(,(preview|develop|staging))*)?$');

-- What new previews' databases start with, per declared database ('' = the app's only database).
CREATE TABLE preview_data (
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  db_id       text NOT NULL DEFAULT '' CHECK (db_id = '' OR db_id ~ '^[a-z0-9-]+:[A-Za-z_][A-Za-z0-9_]*$'),
  source      text NOT NULL CHECK (source IN ('empty', 'env', 'url', 'link', 'upload')),
  from_env    text CHECK (from_env IS NULL OR from_env ~ '^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$'),
  sealed      text CHECK (sealed IS NULL OR length(sealed) <= 16384),   -- url/link: sealed in the browser to the server
  key_id      text,
  upload_url  text,                                                     -- upload: encrypted file, deleted after use
  upload_id   text,
  scrub_sql   text NOT NULL DEFAULT '' CHECK (length(scrub_sql) <= 100000),
  check_sql   text NOT NULL DEFAULT '' CHECK (length(check_sql) <= 100000),
  no_scrub    boolean NOT NULL DEFAULT false,                           -- "this source holds no real data"
  last_job    uuid REFERENCES jobs(id) ON DELETE SET NULL,
  updated_by  bigint REFERENCES users(id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, db_id),
  CHECK ((source = 'env') = (from_env IS NOT NULL)),
  CHECK ((source IN ('url', 'link')) = (sealed IS NOT NULL)),
  CHECK ((source = 'upload') = (upload_url IS NOT NULL AND upload_id IS NOT NULL)),
  CHECK (source IN ('empty', 'env') OR key_id IS NOT NULL)
);

-- Tell every existing project's server the default (previews always get a database: from the template or empty).
INSERT INTO jobs (project_id, server_id, action, env, params, requested_by)
  SELECT id, server_id, 'db', 'settings', jsonb_build_object('op', 'settings', 'auto_create', jsonb_build_array('preview')), 'control-plane'
    FROM projects;
