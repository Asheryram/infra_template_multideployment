-- An app's own output, on request: the dashboard queues a `logs` job, the server's agent reads the environment's
-- containers' last lines (secrets blanked on the server) and reports them as the job's output. Only the latest request
-- per environment is kept: older ones are deleted when a new one is made, because app output can hold personal data.
ALTER TABLE jobs DROP CONSTRAINT jobs_action_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_action_check CHECK (action IN ('deploy', 'destroy', 'redeploy', 'sync-vars', 'db', 'logs'));
