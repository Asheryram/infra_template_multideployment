-- A deploy can carry the workflow's own short-lived GitHub token so the server can pull a PRIVATE image for that one
-- deploy. It's wiped when the agent claims the job (like the bundle), and it expires when the workflow run ends anyway.
ALTER TABLE jobs ADD COLUMN pull_token text CHECK (pull_token IS NULL OR length(pull_token) BETWEEN 20 AND 512);
-- Repos are found by name (the OIDC token's repository) and app, so a repo needs no INFRA_PROJECT_ID variable.
CREATE INDEX IF NOT EXISTS projects_repo_lower ON projects (lower(repo));
