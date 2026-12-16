// The files an app repo needs to use Shiplet: one source for the dashboard's Setup tab, /init.sh and /docs, so they
// never disagree. `__APP__` and `__OWNER__` are filled in per project (or by /init.sh from the repo's git remote).
export const PIPELINE = "Asheryram/infra_template_multideployment/.github/workflows/shiplet.yml@saas";   // → @shiplet-v1 once the first release tag is pushed (scripts/release-shiplet.sh)
export const cpUrl = () => (process.env.PUBLIC_URL ?? "https://shiplet.yramz.site").replace(/\/$/, "");

export const INFRA_YML = `# Tells Shiplet how to run this repo. Reference: __CP__/docs#infra-yml
name: __APP__                       # lowercase letters, digits, dashes: the same name as the project in Shiplet

services:
  app:                              # "app" or "web" gets the plain address: __APP__.<domain>, __APP__-pr-12.<domain>
    image: ghcr.io/__OWNER__/__APP__   # built from ./Dockerfile on every push; no tag here
    port: 3000                      # the port your app listens on (it also gets $PORT)
    health_path: /                  # a path that answers 200 once the app is up
    required_env: []                # variables the app can't start without, e.g. [SESSION_SECRET]
    # build_secrets: [NPM_TOKEN]    # repo secrets the image build may read (RUN --mount=type=secret,id=NPM_TOKEN)
    databases: []                   # a Postgres database per environment, e.g.:
    #  - inject_as: DATABASE_URL
    #    auto_create: [preview]     # every pull request gets its own, from your preview data
    #    scrub_file: .infradeploy/seed/scrub.sql   # optional: the SQL that cleans preview data, reviewed in git
    # A preview's database takes 5 connections at once (develop 10, staging 20): size your pool with the injected
    # DATABASE_POOL_SIZE (node-postgres: max; Prisma: ?connection_limit= on the URL in your start script).
    # build: false                  # only if your own CI already builds and pushes this image (see the docs)

# migrate:                          # run before each rollout (needs a database above)
#   service: app
#   cmd: npm run migrate
`;

export const WORKFLOW_YML = `# Shiplet: a preview for every pull request, a deploy for every tracked branch. You never need to edit this file:
# what deploys is chosen in Shiplet (project → Settings → What deploys); the services come from .infradeploy/infra.yml.
name: shiplet

on:
  pull_request:
    types: [opened, synchronize, reopened, closed]
  push:
    branches: ["**"]                # every push asks Shiplet first; untracked branches skip in seconds
  workflow_dispatch:

concurrency:
  group: shiplet-\${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' && github.event.action != 'closed' }}

permissions:
  contents: read
  packages: write                   # push your image to GitHub's registry
  id-token: write                   # prove to Shiplet which repo is asking (no secrets needed)
  pull-requests: write              # comment the preview link on the PR

jobs:
  shiplet:
    uses: ${PIPELINE}
    with:
      control-plane: __CP__
    # secrets: inherit              # only if a service in infra.yml lists build_secrets
`;

export const AGENTS_MD = `## Deploying (Shiplet)

Every pull request is deployed as a preview at its own address. A comment on the PR (marked
\`<!-- infra-preview:__APP__ -->\`) says **Preview ready** with the links, or **Preview failed** with the reason and the
last lines of server output. Fix the cause in the same PR and push again; the comment updates.

- \`.infradeploy/infra.yml\` describes the services. A new required environment variable goes in \`required_env\` in the
  same PR; a person sets its value in Shiplet. Never commit secrets.
- Need a database? Declare it under the service's \`databases:\` with \`auto_create: [preview]\`. Schema changes go
  through \`migrate:\`.
- Previews sit behind a sign-in. To test one from a script, ask a person for an access token and send it as the
  \`X-Preview-Token\` header.
- Don't edit \`.github/workflows/shiplet.yml\` unless the task is about CI itself.
`;

export const fill = (tpl: string, v: { app: string; owner: string }) =>
  tpl.replaceAll("__APP__", v.app).replaceAll("__OWNER__", v.owner.toLowerCase()).replaceAll("__CP__", cpUrl());

/** The installer behind `curl -fsSL <cp>/init.sh | bash -s -- --app <name>`: writes the three files (never over existing
 *  ones unless --force), taking the GitHub owner from the repo's git remote, then says what's left to do. */
export function initScript() {
  const body = (tpl: string) => tpl.replaceAll("__CP__", cpUrl());
  const cp = cpUrl();
  return [
    "#!/usr/bin/env bash",
    "# Shiplet: set up this repo. Read it before running it: it only writes .infradeploy/infra.yml,",
    "# .github/workflows/shiplet.yml and a section of AGENTS.md, nothing else.",
    `#   curl -fsSL ${cp}/init.sh | bash -s -- --app <name> [--force]`,
    "set -euo pipefail",
    'app="" force=false',
    "while (( $# )); do",
    "  case $1 in",
    "    --app) app=${2:-}; shift 2 ;;",
    "    --force) force=true; shift ;;",
    '    *) echo "unknown option $1" >&2; exit 2 ;;',
    "  esac",
    "done",
    'git rev-parse --show-toplevel >/dev/null 2>&1 || { echo "Run this inside your app\'s git repository." >&2; exit 1; }',
    'cd "$(git rev-parse --show-toplevel)"',
    "remote=$(git remote get-url origin 2>/dev/null || true)",
    '[[ $remote =~ github\\.com[:/]([^/]+)/([^/]+)$ ]] || { echo "The origin remote isn\'t a GitHub repository." >&2; exit 1; }',
    "owner=${BASH_REMATCH[1]} repo=${BASH_REMATCH[2]%.git}",
    "[[ -n $app ]] || app=$(tr 'A-Z_.' 'a-z--' <<< \"$repo\" | tr -cd 'a-z0-9-' | cut -c1-30)",
    '[[ $app =~ ^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$ ]] || { echo "--app: lowercase letters, digits and dashes, at most 30" >&2; exit 2; }',
    "owner_lc=$(tr 'A-Z' 'a-z' <<< \"$owner\")",
    "",
    "put() { # path: write stdin there unless it already exists",
    '  if [[ -e $1 && $force != true ]]; then echo "  kept     $1 (already there; --force replaces it)"; cat > /dev/null; return; fi',
    '  mkdir -p "$(dirname "$1")"; sed -e "s/__APP__/$app/g" -e "s/__OWNER__/$owner_lc/g" > "$1"; echo "  wrote    $1"',
    "}",
    'echo "Setting up $owner/$repo as Shiplet app \\"$app\\":"',
    "put .infradeploy/infra.yml <<'SHIPLET_FILE'",
    body(INFRA_YML) + "SHIPLET_FILE",
    "put .github/workflows/shiplet.yml <<'SHIPLET_FILE'",
    body(WORKFLOW_YML) + "SHIPLET_FILE",
    "if ! grep -qs 'Deploying (Shiplet)' AGENTS.md; then",
    '  { [[ -s AGENTS.md ]] && echo; sed -e "s/__APP__/$app/g"; } >> AGENTS.md <<\'SHIPLET_FILE\'',
    body(AGENTS_MD) + "SHIPLET_FILE",
    '  echo "  updated  AGENTS.md (how coding agents work with previews)"',
    "fi",
    `[[ -f Dockerfile ]] || echo "  note     no ./Dockerfile yet: Shiplet builds your app from one (${cp}/docs#dockerfile)"`,
    "echo",
    'echo "Next:"',
    'echo "  1. Check port and health_path in .infradeploy/infra.yml."',
    'echo "  2. In Shiplet, add the project if it isn\'t there: app \\"$app\\", repo \\"$owner/$repo\\"."',
    'echo "  3. git add .infradeploy .github/workflows/shiplet.yml AGENTS.md && git commit -m \\"Deploy with Shiplet\\" && git push"',
    'echo "  4. Open a pull request: its preview link appears on it within a few minutes."',
    `echo "Guide: ${cp}/docs"`,
    "",
  ].join("\n");
}

/** For teams who write their own workflow: Shiplet's plan and deploy steps around their own build and registry. */
export const OWN_WORKFLOW_YML = `# Your own build and registry, Shiplet's plan and deploy around it. Edit the build job freely: what matters is that it
# pushes the image named in .infradeploy/infra.yml with the tag it hands to the deploy job.
name: deploy

on:
  pull_request:
    types: [opened, synchronize, reopened, closed]
  push:
    branches: ["**"]

permissions:
  contents: read
  id-token: write                   # proves to Shiplet which repo is asking
  pull-requests: write              # the preview comment

jobs:
  plan:                             # should this run deploy, and where? (Shiplet → Settings → What deploys)
    if: github.event.action != 'closed'
    uses: ${PIPELINE.replace("shiplet.yml", "plan-saas.yml")}
    with:
      control-plane: __CP__

  build:
    needs: plan
    if: needs.plan.outputs.deploy == 'true'
    runs-on: ubuntu-latest
    outputs:
      tag: \${{ steps.tag.outputs.tag }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - id: tag
        run: echo "tag=sha-\${GITHUB_SHA::12}" >> "$GITHUB_OUTPUT"
      - uses: docker/login-action@8aa5831fb8d48d8f76594c7ddde61ae58019f550 # v4.8.0 (Docker Hub; another registry: add registry: <host>)
        with:
          username: \${{ secrets.DOCKERHUB_USERNAME }}
          password: \${{ secrets.DOCKERHUB_TOKEN }}
      - uses: docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0
        with:
          push: true
          tags: __OWNER__/__APP__:\${{ steps.tag.outputs.tag }}   # the same image as infra.yml

  deploy:
    needs: [plan, build]
    uses: ${PIPELINE.replace("shiplet.yml", "deploy-saas.yml")}
    with:
      action: deploy
      env-name: \${{ needs.plan.outputs.env-name }}
      tag: \${{ needs.build.outputs.tag }}
      control-plane: __CP__

  destroy:                          # a closed pull request takes its preview with it
    if: github.event_name == 'pull_request' && github.event.action == 'closed'
    uses: ${PIPELINE.replace("shiplet.yml", "deploy-saas.yml")}
    with:
      action: destroy
      env-name: pr-\${{ github.event.pull_request.number }}
      control-plane: __CP__
`;

/** The one-file pipeline pushing to Docker Hub (or any registry) instead of GitHub's. */
export const SHIPLET_OTHER_REGISTRY = `jobs:
  shiplet:
    uses: ${PIPELINE}
    with:
      control-plane: __CP__
    secrets:
      registry-username: \${{ secrets.DOCKERHUB_USERNAME }}
      registry-password: \${{ secrets.DOCKERHUB_TOKEN }}
`;
