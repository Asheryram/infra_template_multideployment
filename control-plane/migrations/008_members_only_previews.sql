-- Previews are always gated by the organization (members, groups, guest links, agent tokens). The server's shared
-- preview password is no longer an option: one password for everyone can't be revoked per person or audited.
UPDATE projects SET preview_access = 'members' WHERE preview_access <> 'members';
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_preview_access_check;
ALTER TABLE projects ADD CONSTRAINT projects_preview_access_check CHECK (preview_access = 'members');

-- Tell every server; running previews switch at their next deploy (each deploy carries the settings too).
INSERT INTO jobs (project_id, server_id, action, env, params, requested_by)
  SELECT id, server_id, 'db', 'settings',
         jsonb_build_object('op', 'settings', 'auto_create', to_jsonb(string_to_array(NULLIF(auto_create, ''), ',')), 'preview_access', 'members'),
         'control-plane'
    FROM projects;
