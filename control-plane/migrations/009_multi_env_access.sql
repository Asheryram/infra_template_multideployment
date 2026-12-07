-- Share links and agent tokens can cover several chosen previews: env is '' (every preview, including future ones)
-- or a comma-separated list of environment names (e.g. 'pr-4,pr-7').
ALTER TABLE guest_links DROP CONSTRAINT IF EXISTS guest_links_env_check;
ALTER TABLE guest_links ADD CONSTRAINT guest_links_env_check
  CHECK (env = '' OR (length(env) <= 400 AND env ~ '^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?(,[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?)*$'));
ALTER TABLE agent_tokens DROP CONSTRAINT IF EXISTS agent_tokens_env_check;
ALTER TABLE agent_tokens ADD CONSTRAINT agent_tokens_env_check
  CHECK (env = '' OR (length(env) <= 400 AND env ~ '^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?(,[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?)*$'));
