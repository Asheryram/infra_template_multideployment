# SaaS mode: hosted control plane, self-run agents

Branch `saas`. The self-hosted platform on `main` keeps working unchanged; SaaS mode is a second way to drive it.

## The split

```
 app repo (GitHub Actions)                 control plane (Vercel + Neon)               customer's server
 ─────────────────────────                 ─────────────────────────────               ─────────────────
 build image ──► POST /api/v1/deploy  ───► check repo + rules, queue job  ◄── short poll ─ agent (one container)
   (GitHub OIDC token, no secret)          dashboard: servers, projects,      report ──►     │ runs the same
 poll GET /api/v1/jobs/:id ◄────────────── deploys, audit                                    ▼ infra CLI as today
 comment on the PR                                                                     Traefik, Postgres, apps
```

- **Control plane** (`control-plane/`, Next.js on Vercel, Neon Postgres): sign-in, servers, projects, the job
  queue, the audit log. It never holds a customer's code, data or secrets, and never connects *to* a server.
- **Agent** (`agent/`, one image): enrolls once, then polls for its server's jobs over outbound HTTPS and runs
  them with the existing `infra` CLI. The customer opens no port for us. From agent 0.6.0 the poll is short: the
  control plane answers at once and, when there is nothing to do, tells the agent how long to wait (`Retry-After`,
  `AGENT_POLL_SECONDS`, default 10). A held request is billed for its whole length on Vercel, so the old 25 s long
  poll kept a function running all day; older agents still get the long poll until they are updated.
- **Workflow** (`.github/workflows/deploy-saas.yml`): what app repos call instead of `deploy-webhook.yml`.

## Trust model

| Who | Proves itself with | Can do |
|---|---|---|
| A person | GitHub sign-in (only `read:user`: we never get code access) | manage their own servers and projects |
| An app repo's workflow | GitHub Actions **OIDC** token (signed by GitHub, ~5 min, audience = our URL) | queue deploys for projects registered **with that exact repo**; read its own jobs |
| An agent | a random key from one-time enrollment (we store only its SHA-256) | claim and report jobs of **its own server** |

Rules that hold in code and are tested (`control-plane/test/`):
- No shared secrets between repos and us. Fork PRs get no OIDC token, so they never deploy.
- The project id is not secret: a request is only accepted when GitHub's signed `repository` claim matches the project's
  repo. Registering someone else's repo gets you nothing: their workflow never sends your id.
- **prod** deploys only when the *signed* `ref` is the production branch (never the request body); only previews can be
  destroyed by a workflow; environment classes are limited per project.
- The agent re-checks every job's shape before running anything and builds argv, never shell strings: a compromised
  control plane still can't inject commands. It can still queue a well-formed deploy: the agent trusts the control plane
  to that extent, as the server trusts its webhook today.
- Deploy output is redacted **on the server** before it is sent (connection-string passwords, `*SECRET/TOKEN/PASSWORD/KEY`
  values). Bundles are deleted from our database as soon as the agent has them.
- Enrollment tokens are single-use and expire after an hour; re-enrolling a server revokes its old key.

## Data model

`users` · `servers` (agent key hash, last seen) · `enroll_tokens` · `projects` (repo → server, allowed environments,
production branch) · `jobs` (queue + result) · `audit`. See `control-plane/migrations/001_init.sql`.

## What is built (milestone 1)

- [x] Schema + migrations; OIDC verification; deploy/poll/report/enroll API; dashboard (servers, install command,
  projects, recent deploys); agent with enrollment, long polling, progress streaming, redaction; reusable workflow.
- [x] Tests: 8 unit tests (rules, OIDC), 18 end-to-end checks (`test/e2e/run.sh`: real control plane + Postgres +
  agent, fake CLI) including cross-repo, forged-token, prod-from-PR, stale-key and malformed-job attacks.

## Next milestones

1. **Ship it:** Vercel project (root `control-plane/`), Neon database in the same region as Vercel functions, GitHub
   OAuth app, `npm run migrate`; build and publish the agent image (`agent/Dockerfile`, not yet built: needs registry
   access); try it on one real server.
2. **Install in one command:** today the agent expects a server already set up with `bootstrap/install.sh`. Next: the
   agent image can run `platform up` itself so a customer needs only Docker.
3. **Organizations and roles:** port the console's policy engine (`platform/console/policy.py`, 14 tests) so teams
   share servers with the same Privileged-action rules.
4. **Billing and limits:** per-plan server and preview counts (Stripe), rate limits on the deploy API.
5. **Console features in the dashboard:** variables, databases (seed, move to Neon), logs — each as a job the agent runs,
   so data still never passes through us except what the person explicitly asks to see.

## Why this shape

- Previews and prod still run on the customer's machine: their data and their bill, our software.
- What is valuable and hard to copy (dashboard, policies, queue, integrations) never leaves us; the agent is a thin
  runner around the open CLI.
- Vercel only hosts what suits it: short requests and pages. Long-running work stays on servers built for it.
