-- Managed organizations: platform admins (PLATFORM_ADMIN_GITHUB_IDS) create organizations and appoint their owners and
-- admins; nobody can create one for themselves. Organization admins then manage their own members.

-- A person can be added before they ever sign in (looked up on GitHub by username). Until then last_login_at is NULL.
ALTER TABLE users ADD COLUMN last_login_at timestamptz;
UPDATE users SET last_login_at = created_at;
CREATE UNIQUE INDEX users_login_lower ON users (lower(login));

ALTER TABLE organizations ADD COLUMN created_by bigint REFERENCES users(id) ON DELETE SET NULL;
-- A suspended organization keeps its data, but its members can't open it and its repos can't deploy.
ALTER TABLE organizations ADD COLUMN suspended_at timestamptz;

-- No more personal organizations. Existing ones keep everything in them and become ordinary organizations,
-- which a platform admin can rename.
UPDATE organizations SET personal = false WHERE personal;

CREATE INDEX audit_org_time ON audit (org_id, at DESC);
