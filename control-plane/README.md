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

1. New Vercel project from this repo, **Root Directory** `control-plane`.
2. Neon: create a project **in the same region as your Vercel functions**; run `npm run migrate` once with its *direct*
   URL; set `DATABASE_URL` in Vercel to the *pooled* URL.
3. GitHub → Settings → Developer settings → OAuth Apps: callback `https://<your-domain>/api/auth/callback/github`.
   Set `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, `AUTH_SECRET`.
4. Set `PUBLIC_URL` and `OIDC_AUDIENCE` to `https://<your-domain>` (the same value app repos use as the audience).
5. Set `PLATFORM_ADMIN_GITHUB_IDS` to your GitHub **numeric** id (`https://api.github.com/users/<you>` → `id`).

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
   and call `Asheryram/infra_template_multideployment/.github/workflows/deploy-saas.yml@saas` where the workflow
   used `deploy-webhook.yml` (same inputs, no secrets).
