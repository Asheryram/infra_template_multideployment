# Changelog

App repos call this repo's reusable workflows (`build-image.yml`, `deploy-webhook.yml`, `destroy-env.yml`) and rely on
the `infra.yml` format. Anything that changes either is listed here. Breaking changes bump the major version tag
(`v1` → `v2`) so app repos pinned to `@v1` never break by surprise. See [docs/releasing.md](docs/releasing.md).

## Unreleased

### Added
- Shiplet workflows are released as `shiplet-v1` (moves to compatible releases) and `shiplet-v1.x.y` (never moves),
  released by CI when `.github/shiplet-version` changes (`release-shiplet.yml` → `scripts/release-shiplet.sh`). New repos use `@shiplet-v1`; repos on `@saas` keep working, with a warning.
  (`v1` stays the self-hosted release.)
- `infra.yml`: `build: false` on a service: your own CI builds and pushes `<image>:sha-<12>`; the Shiplet run waits for
  it and refuses an image whose `org.opencontainers.image.revision` label names another commit.
- `infra.yml`: `scrub_file` / `check_file` on a database: cleaning SQL kept in the repo. Shiplet reads it from the
  production branch only and uses a new version once an admin approves it (project → Databases).
- Next to each injected database URL, `<NAME>_POOL_SIZE` (`DATABASE_URL` → `DATABASE_POOL_SIZE`): 3 / 8 / 18 / 20 by
  class, under the connection caps.
- Agent 0.6.1: a failed deploy carries 300 lines per container of the app's output (secrets blanked); the control
  plane keeps it with that deploy for 3 days (job page, and the Logs page lists recent failures).

### Changed
- Every action in the workflows is pinned to a commit of its current release, all on Node 24 (checkout 7.0.1,
  github-script 9.0.0, setup-buildx 4.4.1, login 4.8.0, build-push 7.4.0, setup-python 7.1.0).
- SaaS agent 0.6.0 short-polls the control plane instead of holding a request open for 25 s. On Vercel this cuts the
  control plane's provisioned memory from one function running all day to a few seconds an hour. Jobs start within
  `AGENT_POLL_SECONDS` (default 10 s) instead of about 1.5 s. Run `sudo infra-agent-update` on each server: agents
  older than 0.6.0 keep the long poll and keep costing as before.

## v1.0.0 — 2026-12-06

First versioned release. App repos pin the reusable workflows to `@v1`.

### Added
- `infra.yml`: `auto_create: [preview|develop|staging]` per database. Previews get their database on first deploy.
- `infra.yml`: `check:` runs a command against the live services after a deploy and reports it on the PR.
- `infra db seed <app> <env> --from <env>` and console **Database → Seed from…**.
- `infra db template <app> --from <env> --scrub <sql> [--check <sql>]`: sanitised preview seed built on the server.
- `infra db restore-drill` (monthly from cron) and a host-check alert when it fails or is overdue.
- `infra project report [--json]`.
- `infra db move <app> <env> --to-url-file <file>`: move a database to an external Postgres such as Neon (stop, copy in one transaction, verify, switch the variable, redeploy; the old one is kept for rollback). External prod databases are dumped nightly and never reach previews.
- Backups now include the audit logs, the console access database (organizations, groups, policies) and the project registry; a dedicated server running prod alerts when backups never leave it.
- Alerts: ntfy phone push (`NTFY_TOPIC`, urgent for prod down / platform down), prod URL probe in host-check, outside heartbeat (`HEARTBEAT_URL`).
- PR comment on **failed** preview deploys: reason, missing variables, pending databases, redacted output.
- Inventory: `PREVIEW_COMMON_SECRETS` (keep the console's `common` scope out of previews) and `ALLOW_PREVIEW_PROD_DB`.
- `AGENTS.md` for this repo and `app-kit/AGENTS.md` for app repos.

### Changed
- **Privileged actions are platform-admin only.** Organization admins no longer hold or grant `environment:Destroy`, `database:Wipe/Dump/Restore/RevealUrl`, `secrets:Reveal` or `resources:Write`. Policies saved by an organization admin that allowed them stop granting them; a platform admin re-saves any that should.
- A preview deploy is refused when a variable points at any prod database on the shared Postgres.
- Preview databases are cloned from the `infra db template` seed (this never worked before; see Fixed).

### Fixed
- `infra db template` had no effect: new previews were always created empty.
- The pre-migration snapshot never saved anything (it dumped a database name that does not exist).
- CI lint passes; the console access tests load again.
