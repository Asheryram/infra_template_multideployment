-- A variable can be set for one pull request's preview only (scope 'pr-12', or 'pr-12.<service>'). The server already
-- reads <env>.env after the class file (scripts/lib/common.sh runtime_var_files), so these override Previews values.
-- They are removed when the preview is removed.
ALTER TABLE project_vars DROP CONSTRAINT IF EXISTS project_vars_scope_check;
ALTER TABLE project_vars ADD CONSTRAINT project_vars_scope_check
  CHECK (scope ~ '^(common|preview|develop|staging|prod|pr-[1-9][0-9]{0,6})(\.[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?)?$');
