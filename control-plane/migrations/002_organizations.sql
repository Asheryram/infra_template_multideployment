-- Organizations: servers, projects and deploys belong to an organization, not to a person.
-- Every user gets a personal organization; teams create shared ones and invite people with a role.

CREATE TYPE org_role AS ENUM ('viewer', 'operator', 'maintainer', 'admin', 'owner');

CREATE TABLE organizations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text UNIQUE NOT NULL,          -- in URLs: /o/<slug>
  name        text NOT NULL,
  personal    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        org_role NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX memberships_user ON memberships (user_id);

-- Invite links: shown once, single use, 7 days. Only the hash is stored.
CREATE TABLE invites (
  token_hash  text PRIMARY KEY,
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role        org_role NOT NULL CHECK (role <> 'owner'),
  created_by  bigint REFERENCES users(id) ON DELETE SET NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  used_by     bigint REFERENCES users(id) ON DELETE SET NULL
);

-- Existing rows: one personal organization per user, owned by them.
INSERT INTO organizations (slug, name, personal)
  SELECT lower(regexp_replace(login, '[^A-Za-z0-9-]', '-', 'g')) || '-' || id, login, true FROM users;
INSERT INTO memberships (org_id, user_id, role)
  SELECT o.id, u.id, 'owner' FROM users u
    JOIN organizations o ON o.slug = lower(regexp_replace(u.login, '[^A-Za-z0-9-]', '-', 'g')) || '-' || u.id;

ALTER TABLE servers ADD COLUMN org_id uuid REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE projects ADD COLUMN org_id uuid REFERENCES organizations(id) ON DELETE CASCADE;
UPDATE servers s SET org_id = m.org_id FROM memberships m JOIN organizations o ON o.id = m.org_id AND o.personal
  WHERE m.user_id = s.owner_id;
UPDATE projects p SET org_id = m.org_id FROM memberships m JOIN organizations o ON o.id = m.org_id AND o.personal
  WHERE m.user_id = p.owner_id;
ALTER TABLE servers ALTER COLUMN org_id SET NOT NULL;
ALTER TABLE projects ALTER COLUMN org_id SET NOT NULL;

-- owner_id now only records who created it
ALTER TABLE servers RENAME COLUMN owner_id TO created_by;
ALTER TABLE projects RENAME COLUMN owner_id TO created_by;
ALTER TABLE servers ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE projects ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE servers DROP CONSTRAINT servers_owner_id_name_key;
ALTER TABLE servers ADD CONSTRAINT servers_org_name_key UNIQUE (org_id, name);
CREATE INDEX servers_org ON servers (org_id);
CREATE INDEX projects_org ON projects (org_id);

ALTER TABLE audit ADD COLUMN org_id uuid REFERENCES organizations(id) ON DELETE CASCADE;

-- deleting a person must not delete the team's servers and projects they created
ALTER TABLE servers DROP CONSTRAINT servers_owner_id_fkey;
ALTER TABLE servers ADD CONSTRAINT servers_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE projects DROP CONSTRAINT projects_owner_id_fkey;
ALTER TABLE projects ADD CONSTRAINT projects_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
