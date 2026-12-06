# Deploying this repo (for coding agents and people)

This repo is deployed by an infra platform. You never touch the server: you change code, open a pull request, and the
platform deploys a **preview** of it at its own URL.

## The loop

1. Push a branch and open a pull request. CI builds the image(s) and asks the platform to deploy `pr-<number>`.
2. Within a few minutes a comment appears on the PR, marked `<!-- infra-preview:<app> -->`, and is updated on every push:
   - **Preview ready**: a table of URLs. Test against those.
   - **Preview failed**: the reason, any missing variables, databases not created yet, and the last lines of server
     output with secrets redacted. Fix the cause in the same PR and push again.
3. Previews sit behind a login. Closing the PR deletes the preview and its database.

## Rules

- `.infradeploy/infra.yml` describes the services. Unknown keys are rejected, and the failure comment says which one.
- A feature that needs a new environment variable adds it to that service's `required_env` **in the same PR**. Non-secret
  values go in `.infradeploy/env/<class>.env`. Secrets are set by a person in the console. Never commit a secret.
- Need a database? Declare it under the service's `databases:` with `auto_create: [preview]`, and every preview gets one
  (copied from a sanitised seed if the operator has set one, otherwise empty). Run schema changes through `migrate:`.
  You cannot create prod databases from the manifest.
- If `infra.yml` has a `check:`, it runs after every preview deploy and its result is in the same PR comment. Keep it
  green; extend it when you add a user-facing feature.
- Keep the service's `health_path` and the image's `HEALTHCHECK` working: prod deploys roll back automatically when the
  new version is unhealthy or returns errors.
- Don't change `.github/workflows/deploy.yml` unless the task is about CI itself.
