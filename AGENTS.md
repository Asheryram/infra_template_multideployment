# Working on this repo (for coding agents and people)

This repo runs a shared server: Traefik, Postgres, Keycloak, a console, and one Docker Compose stack per app environment
(prod, staging, develop, and one preview per pull request). App repos only carry `.infradeploy/infra.yml` (see `app-kit/`).

**What to work on:** `docs/PLAN.md` is the to-do list. Take the first open item, do only that item, tick it there in the
same PR, and move "next up" at the top of the plan.

## Rules that are never broken

1. **Shared host.** Never touch a container, network, volume, image or database that isn't labelled
   `infra.managed=true` and named with the `infra-` prefix. No `docker system prune`, no global `docker rm`, no host-wide
   settings unless `HOST_MODE=dedicated`. See `docs/shared-host.md`.
2. **One code path.** The CLI (`bin/infra` → `scripts/*.sh`) does the work. The console (`platform/console/console.py`)
   and CI only call it. Don't put deploy logic in the console or in workflows.
3. **A pull request must never gain power over prod.** Nothing in `infra.yml` may create, read or link prod resources,
   or reach another project (links between projects live in the console, not in the manifest). New manifest keys
   go through `scripts/parse-manifest.py`'s `validate()`, with a rejection test.
4. **No secrets in git.** `inventory/*.env` (except `*.example`) and `/etc/infra/*` stay out of the repo. Log lines
   and PR comments must not print connection strings or secret values.
5. **Dangerous commands ask twice.** Anything that drops or overwrites data refuses prod unless a
   `--i-really-mean-prod` / `--allow-prod` flag is given, and takes the stack lock (`acquire_lock`).

## Tests

Run these before every commit. They need no server:

```bash
find . -type f -name '*.sh' -not -path './app-kit/*' -not -path '*/node_modules/*' -print0 | xargs -0 shellcheck -x -S warning && shellcheck -x -S warning bin/infra
bash local/test-manifest-parser.sh
bash local/test-db-loops.sh
bash local/test-resource-limits.sh
bash local/test-preview-containment.sh
python3 local/test_console_access.py
python3 local/test_console_db_transfer.py
python3 local/test_policy.py
python3 local/test_console_injected_dbs.py
python3 local/test_agent_vars.py      # needs control-plane/node_modules and python3-cryptography
python3 local/test_agent_db.py        # same
python3 local/test_preview_gate.py    # same
python3 local/test_agent_logs.py
python3 local/test_agent_poll.py
python3 local/fuzz_test.py          # pip install hypothesis
```

These need the local "fake VPS" (WSL or Multipass, see `docs/onboarding-local.md`). Say in the PR whether you ran them:

```bash
sudo -u deploy bash /opt/infra/local/smoke-test.sh
sudo bash /opt/infra/local/e2e/run.sh
sudo bash /opt/infra/local/verify-isolation.sh
```

## Conventions

- Bash: `set -Eeuo pipefail` comes from `scripts/lib/common.sh`; use `log`, `warn`, `die`. Read rows that call
  `docker exec -i` from fd 3, never stdin (see `local/test-db-loops.sh` for why).
- Every shellcheck exception is a `# shellcheck disable=…` comment with the reason on the same line.
- Shiplet's reusable workflows (`shiplet.yml`, `plan-saas.yml`, `deploy-saas.yml`) reach app repos only through a release
  (bump `.github/shiplet-version`; CI runs `scripts/release-shiplet.sh`, see `control-plane/README.md`). Within `shiplet-v1`, keep every existing repo working:
  new inputs optional, nothing removed or renamed, and the control plane keeps answering older workflows.
- Docs change in the same PR as the behaviour: `README.md`, `app-kit/README.md`, the annotated
  `app-kit/.infradeploy/infra.yml`, `docs/runbook.md`.
- One PR per PLAN item, small commits, the commit message says what changed for the person running the server.
