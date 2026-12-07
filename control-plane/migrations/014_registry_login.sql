-- A project can pull from a PRIVATE registry other than GitHub's (Docker Hub, GitLab, Google, a registry of your own).
-- The token is sealed in the browser to the project's server key, like a secret variable: this database only holds
-- ciphertext. It reaches the server with the variables (sync-vars) and is used for `docker login` before each deploy.
ALTER TABLE projects ADD COLUMN registry_host text CHECK (registry_host IS NULL OR registry_host ~ '^[a-z0-9.-]+(:[0-9]{1,5})?$'),
                     ADD COLUMN registry_user text CHECK (registry_user IS NULL OR registry_user ~ '^[A-Za-z0-9._@+-]{1,128}$'),
                     ADD COLUMN registry_sealed text CHECK (registry_sealed IS NULL OR length(registry_sealed) <= 16384),
                     ADD COLUMN registry_key_id text;
