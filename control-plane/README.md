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

## Connect an app repo

1. Dashboard → add a server, run the install command on it.
2. Dashboard → add a project; copy its id.
3. In the app repo: Actions **variables** `INFRA_CONTROL_PLANE=https://<your-domain>` and `INFRA_PROJECT_ID=<id>`,
   and call `Asheryram/infra_template_multideployment/.github/workflows/deploy-saas.yml@saas` where the workflow
   used `deploy-webhook.yml` (same inputs, no secrets).
