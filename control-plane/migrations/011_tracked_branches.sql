-- What a project deploys, decided here rather than by each repo's workflow:
--   prod_branch    → prod     ('' = production off)
--   staging_branch → staging  ('' = off)
--   develop_branch → develop  ('' = off)
--   previews       → pr-<n> for every pull request (on/off)
-- Any other branch is ignored, and an environment only accepts deploys from its own branch (the signed OIDC ref).
ALTER TABLE projects ADD COLUMN staging_branch text NOT NULL DEFAULT '',
                     ADD COLUMN develop_branch text NOT NULL DEFAULT '',
                     ADD COLUMN previews boolean NOT NULL DEFAULT true;
ALTER TABLE projects ADD CONSTRAINT projects_branches_check CHECK (
  prod_branch ~ '^([A-Za-z0-9._/-]{1,200})?$' AND staging_branch ~ '^([A-Za-z0-9._/-]{1,200})?$' AND develop_branch ~ '^([A-Za-z0-9._/-]{1,200})?$'
  AND (prod_branch = '' OR prod_branch NOT IN (staging_branch, develop_branch))
  AND (staging_branch = '' OR staging_branch <> develop_branch));
-- existing projects keep what they could do: previews were allowed if their env list said so
UPDATE projects SET previews = (',' || envs || ',') LIKE '%,preview,%';
