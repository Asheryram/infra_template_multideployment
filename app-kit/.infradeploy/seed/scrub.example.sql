-- Sanitise a copy of a real database before it becomes the seed every preview is cloned from.
-- Used by the operator:  infra db template <app> --from staging --scrub scrub.sql --check check.sql
-- Runs in ONE transaction on a scratch copy, as the database's owner. If anything fails, nothing is promoted.
-- Replace the tables and columns below with yours. When you add a column that holds personal data, add it here
-- in the same pull request.

-- People: keep the rows (so the app has realistic volumes), replace everything that identifies someone.
UPDATE users SET
  email      = 'user' || id || '@example.test',
  name       = 'User ' || id,
  phone      = NULL,
  password_hash = NULL;  -- or a hash of one known test password, made with your app's own hashing

-- Secrets the app stored: never copy them.
DELETE FROM sessions;
DELETE FROM api_tokens;
DELETE FROM password_resets;

-- Free text often holds personal data: blank it or replace it.
UPDATE orders SET delivery_note = NULL, address_line = 'Example street ' || id;

-- Keep it small and quick to clone: drop old event history.
DELETE FROM audit_events WHERE created_at < now() - interval '30 days';
