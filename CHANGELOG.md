# Changelog

App repos call this repo's reusable workflows (`build-image.yml`, `deploy-webhook.yml`, `destroy-env.yml`) and rely on
the `infra.yml` format. Anything that changes either is listed here. Breaking changes bump the major version tag
(`v1` → `v2`) so app repos pinned to `@v1` never break by surprise. See [docs/releasing.md](docs/releasing.md).

## Unreleased

### Changed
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
