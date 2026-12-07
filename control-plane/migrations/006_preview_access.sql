-- Who may open a project's previews: 'members' (any member of its organization, signed in with GitHub through the control
-- plane: the server's preview gate checks a signed one-hour pass) or 'password' (the server's shared preview password).
ALTER TABLE projects ADD COLUMN preview_access text NOT NULL DEFAULT 'members' CHECK (preview_access IN ('members', 'password'));

-- Send every server its projects' settings again, now including preview access.
INSERT INTO jobs (project_id, server_id, action, env, params, requested_by)
  SELECT id, server_id, 'db', 'settings',
         jsonb_build_object('op', 'settings', 'auto_create', to_jsonb(string_to_array(NULLIF(auto_create, ''), ',')), 'preview_access', preview_access),
         'control-plane'
    FROM projects;
