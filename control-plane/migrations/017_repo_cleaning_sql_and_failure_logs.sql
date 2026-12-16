-- 1. Cleaning SQL kept in the app's repo (infra.yml: databases[].scrub_file / check_file).
--    The workflow sends it from the production branch only (merged, reviewed code), never from a pull request. A new
--    version waits in `pending_*` until an admin approves it; preview data is only ever built with the approved one.
--    A row whose approved SQL is empty means "the repo no longer provides it": the dashboard's own SQL applies again.
CREATE TABLE repo_sql (
  project_id      uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  db_id           text NOT NULL CHECK (db_id ~ '^[a-z0-9-]+:[A-Za-z_][A-Za-z0-9_]*$'),
  scrub_file      text NOT NULL DEFAULT '',
  check_file      text NOT NULL DEFAULT '',
  pending_scrub   text CHECK (length(pending_scrub) <= 100000),
  pending_check   text CHECK (length(pending_check) <= 100000),
  pending_hash    text,                                     -- sha256 of scrub NUL check; NULL = nothing waiting
  pending_commit  text,
  pending_at      timestamptz,
  approved_scrub  text NOT NULL DEFAULT '' CHECK (length(approved_scrub) <= 100000),
  approved_check  text NOT NULL DEFAULT '' CHECK (length(approved_check) <= 100000),
  approved_hash   text,                                     -- NULL = never approved
  approved_commit text,
  approved_by     bigint REFERENCES users(id) ON DELETE SET NULL,
  approved_at     timestamptz,
  PRIMARY KEY (project_id, db_id),
  CHECK ((pending_hash IS NULL) = (pending_scrub IS NULL AND pending_check IS NULL))
);

-- 2. App output at the moment a deploy failed, kept with that deploy for a few days (it can hold personal data), so a
--    failed preview can be debugged after its containers are gone. Same readers as the Logs page.
ALTER TABLE jobs ADD COLUMN app_logs text CHECK (length(app_logs) <= 200000);
ALTER TABLE jobs ADD COLUMN app_logs_until timestamptz;
CREATE INDEX jobs_app_logs_until ON jobs (app_logs_until) WHERE app_logs IS NOT NULL;
