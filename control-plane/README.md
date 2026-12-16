# Control plane (SaaS mode)

Next.js app for Vercel with a Neon Postgres database. Design and trust model: [../docs/saas/architecture.md](../docs/saas/architecture.md).

## Run locally

```bash
npm install
cp .env.example .env.local        # fill in; OIDC_AUDIENCE/PUBLIC_URL = http://localhost:3000 locally
DATABASE_URL=… npm run migrate
npm run dev
```

## Tests

```bash
npm test                                                           # unit: request rules, OIDC verification
E2E_PG=postgres://postgres@localhost:5432 bash test/e2e/run.sh     # control plane + Postgres + real agent
```

## Deploy to Vercel

The Vercel project is connected to this repository: every push to `saas` (the production branch, set under
Settings → Environments → Production) deploys production. Build command:

    if [ "$VERCEL_ENV" = production ]; then DATABASE_URL="$DATABASE_URL_DIRECT" node scripts/migrate.mjs; fi && next build

Migrations run only for production builds, so pushing a branch never changes the live database. Other branches get
preview deployments behind Vercel Authentication. They still share the production database at runtime: before
anyone else pushes branches here, point the preview environment's DATABASE_URL at a Neon branch of its own.

1. New Vercel project from this repo, **Root Directory** `control-plane`.
2. Neon: create a project **in the same region as your Vercel functions**; run `npm run migrate` once with its *direct*
   URL; set `DATABASE_URL` in Vercel to the *pooled* URL.
3. GitHub → Settings → Developer settings → OAuth Apps: callback `https://<your-domain>/api/auth/callback/github`.
   Set `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, `AUTH_SECRET`.
4. Set `PUBLIC_URL` and `OIDC_AUDIENCE` to `https://<your-domain>` (the same value app repos use as the audience).
5. Set `PLATFORM_ADMIN_GITHUB_IDS` to your GitHub **numeric** id (`https://api.github.com/users/<you>` → `id`).
6. Optional: `AGENT_POLL_SECONDS` (2 to 60, default 10) is how long an idle agent waits between asks for a job. Lower
   means jobs start sooner; higher means fewer function calls.

## Who can do what

Organizations are **managed**: nobody can create one for themselves.

| Who | How they get it | Can |
|---|---|---|
| Platform admin | `PLATFORM_ADMIN_GITHUB_IDS` (env var only, never the UI or DB) | `/admin`: create organizations and name their owner, add/remove anyone with any role, rename, suspend/restore, see every organization's audit log |
| Owner | appointed by a platform admin or another owner | everything in the organization, including admins and owners |
| Admin | owner adds them | servers, members up to maintainer |
| Maintainer / operator / viewer | admin adds them | projects / redeploys / read-only |

People are added **by GitHub username** and get access the moment they sign in (they don't need to have signed in
first), or by a single-use invite link. Anyone can sign in with GitHub, but sees only "no organization yet" until
they are added. Every admin action is written to the organization's audit log as `admin:<login>`, which its members
can read on the Members page. A suspended organization keeps its data, but members can't open it, its invites stop
working and its repos can't deploy.

## Connect an app repo

1. Dashboard → add a server, run the install command on it.
2. Dashboard → add a project; copy its id.
3. In the app repo: Actions **variables** `INFRA_CONTROL_PLANE=https://<your-domain>` and `INFRA_PROJECT_ID=<id>`,
   and call `Asheryram/infra_template_multideployment/.github/workflows/deploy-saas.yml@shiplet-v1` where the workflow
   used `deploy-webhook.yml` (same inputs, no secrets).

## Releasing the workflows

App repos run the workflows at a release tag, never at the `saas` branch: `shiplet-v1` moves to each compatible release,
`shiplet-v1.2.0` never moves. To release, change `.github/shiplet-version` (e.g. `1.0.0` → `1.0.1`) on `saas`: the `release-shiplet.yml` workflow
checks it and runs `scripts/release-shiplet.sh <version> --push`. (The script also works by hand from a clean `saas`.) A compatible
release keeps every existing repo working without edits: new inputs are optional, nothing is removed or renamed
(inputs, outputs, permissions, infra.yml keys), and the control plane keeps answering older workflows. Anything else
is `shiplet-v2`. Runs still calling `@saas` get a warning asking them to switch.

## Variables and secrets

Project page → **Variables and secrets**. Each variable belongs to one environment: Previews, develop, staging,
Production or All environments. These are the same files the server's own CLI uses (`/etc/infra/secrets/<app>/<scope>.env`),
so precedence is unchanged: repo `.infradeploy/env/` files, then All environments, then the environment's own value.
Previews never receive All-environments values unless the server sets `PREVIEW_COMMON_SECRETS=true`.

| | Plain variable | Secret |
|---|---|---|
| Stored in the control plane | as is | **encrypted in the browser** to the project's server |
| Visible in the dashboard | yes, to members | never, to anyone (re-enter to change) |
| Readable by the control plane, its database or its operators | yes | **no** |

How secrets stay end-to-end encrypted:

1. On first start the agent makes an RSA-3072 key pair (`/etc/infra/agent-enc.pem`, root-only) and publishes the
   public half (`POST /api/v1/agent/key`).
2. The browser seals each value with WebCrypto: a fresh AES-256-GCM key encrypts it, RSA-OAEP-SHA256 wraps that key.
   The project, scope and name are the GCM associated data, so a sealed value copied to another variable or project
   won't open.
3. The control plane stores only the ciphertext. When something changes it queues one `sync-vars` job; the agent gets
   the current set when it claims it, decrypts on the server and rewrites its managed env files (files edited by hand
   on the server are left alone and reported).
4. **Redeploy** an environment to apply the change (same image, new variables).

Who can change what: maintainers manage Previews/develop/staging; only admins change Production and All environments.
Operators redeploy non-prod; redeploying prod needs maintainer. Every change is in the organization's Activity log
(names only, never values). If a server is reinstalled it gets a new key: secrets sealed to the old one are flagged
"re-enter" on the project page.

## Databases

Project page → **Databases**. Per running environment: **Check** (names, sizes, states), **Create**, **Copy** another
environment's data in, **Wipe** (type the environment's name). Each starts a job on the server (`infra db …`) and then
redeploys that environment. Production data is never wiped or overwritten from the dashboard; creating a prod database
and copying *from* prod need admin.

**Preview data**: what every new preview's database starts with:

| Source | How it reaches the server |
|---|---|
| Empty | nothing to copy; migrations create the tables |
| Copy of an environment | the server copies it locally |
| Link to a dump file | the link is sealed in the browser to the server's key; the server downloads it |
| Postgres connection string | sealed the same way; the server dumps it (`infra db template --from-url-file`) |
| Upload a dump file | encrypted in the browser in 8 MB AES-GCM chunks, stored encrypted in Vercel Blob, deleted as soon as the server has it (and after a day regardless) |

pg_dump archives and plain `.sql`, gzipped or not. Optional **clean-up SQL** runs before previews can use the data;
**check SQL** must return no rows or the build is refused and the previous data stays. Live sources (an environment, a
connection string) need clean-up SQL or an explicit "holds no real data"; copying prod needs admin *and* clean-up SQL.
On the server all of this runs as the template's own Postgres role, never the superuser, so a hostile dump can't reach
other apps' data or run programs.

**Create databases automatically** (default: previews): a missing database is created on deploy for these classes, from
the preview data or empty. Never prod. The app's `infra.yml` must declare its databases (`databases:` under a service).

## Who can open previews (sign-in instead of a shared password)

Project page → **Who can open previews** (admins). Three layers:

| Layer | Who | How | Revoked |
|---|---|---|---|
| Members | everyone in the organization, **or** owners, admins and chosen **groups** (Groups page) | sign in with GitHub | within an hour of removal |
| Guests | anyone with a **share link** (all previews or one), 1 hour to 30 days | open the link | withdraw: within an hour |
| Agents | a named **access token** (all previews or one), 7 to 90 days | `X-Preview-Token` header; stripped before the app | revoke: within a minute |

Or **Shared password**: the server's single preview password (the layers above then don't apply).

With **Members**, a preview opens only for people signed in with GitHub who belong to the project's organization, at
any role. Onboarding someone is just adding their GitHub username to the organization; removing them locks them out
within an hour.

1. Traefik asks the server's **preview gate** (`infra-preview-gate`, started by the agent from its own image: read-only,
   no Docker socket, unprivileged, 64 MB) before serving a preview (`preview-gate@file` forwardAuth).
2. Without a pass, the gate sends the browser to `/preview-auth` here. Signed-in members get a **pass**: an ES256 JWT
   for exactly this server, host, app and environment, valid for an hour. It is only issued for hosts the environment
   really serves, per its last deploy.
3. Back on the preview host, `/_infra/auth` checks the pass with the public key from `/api/v1/preview-auth/jwks` and
   keeps it in a host-only `__Host-` cookie (Secure, HttpOnly, SameSite=Lax). The app receives `X-Forwarded-User`.

The signing key is derived from `AUTH_SECRET` (HKDF), so there is no extra secret; rotating `AUTH_SECRET` rotates it.
If the gate is down, previews answer with an error: they fail closed. Every preview sign-in is in the organization's
Activity log (`preview:open`). Running previews switch at their next deploy or **Redeploy**.
