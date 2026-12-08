-- Admins have the last word on preview sign-in.
--   preview_auth_locked: previews always need sign-in, whatever a pull request's infra.yml says (a pull request
--     deploys its own infra.yml before anyone reviews it, so it could otherwise open its own preview).
--   preview_public: one preview open to anyone until a time, { "pr-12": "2026-12-10T18:00:00Z" }. The gate on the
--     server checks the time on every request, so it closes by itself.
ALTER TABLE projects ADD COLUMN preview_auth_locked boolean NOT NULL DEFAULT false;
ALTER TABLE projects ADD COLUMN preview_public jsonb NOT NULL DEFAULT '{}'::jsonb;
