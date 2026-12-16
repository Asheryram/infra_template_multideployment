import Link from "next/link";
import { AGENTS_MD, INFRA_YML, OWN_WORKFLOW_YML, SHIPLET_OTHER_REGISTRY, WORKFLOW_YML, cpUrl, fill } from "@/lib/starter";
import { Brand } from "../ui";

export const metadata = {
  title: "Guide",
  description: "How to put a repository on Shiplet: two files, no secrets, a preview for every pull request.",
};

const ex = { app: "my-shop", owner: "your-name" };

/** The public guide. Sign-in is by invitation, so everything a new team member needs is here, before and after. */
export default function Docs() {
  const cp = cpUrl();
  return (
    <div className="docs">
      <header className="docs-top"><Brand href="/" /><Link href="/dashboard" className="docs-signin">Sign in</Link></header>

      <h1>Getting started with Shiplet</h1>
      <p className="lead">Shiplet deploys every pull request to its own address on your team&apos;s server, with its own database,
        and deploys the branches you choose. You add two files to a repository; there are no secrets to copy anywhere.</p>

      <nav className="docs-toc" aria-label="On this page">
        <a href="#before">Before you start</a><a href="#add">1. Add the project</a><a href="#files">2. Add the files</a>
        <a href="#pr">3. Open a pull request</a><a href="#infra-yml">infra.yml</a><a href="#dockerfile">Dockerfile</a>
        <a href="#registries">Other registries</a><a href="#own-workflow">Your own workflow</a>
        <a href="#deploys">What deploys</a><a href="#variables">Variables and secrets</a><a href="#logs">Logs</a><a href="#databases">Databases</a>
        <a href="#access">Who can open previews</a><a href="#agents">Coding agents</a><a href="#trouble">When something fails</a>
      </nav>

      <section id="before"><h2>Before you start</h2>
        <ul>
          <li><b>An invitation.</b> Access is by invitation: someone adds your GitHub username to their organization in Shiplet.
            Then <Link href="/dashboard">sign in with GitHub</Link>. Shiplet only reads your public profile.</li>
          <li><b>A server in the organization.</b> Your organization&apos;s admin connects one (Overview → Add a server: one command on
            any Linux VPS). Apps run there, not on Shiplet.</li>
          <li><b>A repository on GitHub</b> with a <a href="#dockerfile">Dockerfile</a> that builds your app.</li>
        </ul>
      </section>

      <section id="add"><h2>1. Add the project</h2>
        <p>In Shiplet, on your organization&apos;s Overview: <b>Add a project</b>. Give it the app name (lowercase letters, digits and
          dashes; it becomes the address), the repository as <code>owner/name</code>, the server, and <a href="#deploys">what
          deploys</a>: production from <code>main</code> and a preview for every pull request is a good start.</p>
        <p>The project&apos;s <b>Setup</b> tab then shows everything below filled in for it, and ticks the steps off as they happen.</p>
      </section>

      <section id="files"><h2>2. Add the files</h2>
        <p>In a terminal, inside your repository:</p>
        <pre>{`curl -fsSL ${cp}/init.sh | bash -s -- --app my-shop`}</pre>
        <p className="hint">It writes the two files below (filled in from your git remote) and a short section of <code>AGENTS.md</code>,
          never over files you already have. <a href={`${cp}/init.sh`}>Read it first</a> if you like. Or copy them by hand:</p>
        <h3><code>.infradeploy/infra.yml</code>: how to run your app</h3>
        <pre>{fill(INFRA_YML, ex)}</pre>
        <h3><code>.github/workflows/shiplet.yml</code>: you never edit this</h3>
        <pre>{fill(WORKFLOW_YML, ex)}</pre>
        <p className="hint" id="versions"><b>Versions.</b> <code>@shiplet-v1</code> is a release tag: it only moves to releases that keep
          every existing repo working (new options are optional; nothing you use is removed or renamed). To freeze on one exact
          release, use its own tag, e.g. <code>@shiplet-v1.0.0</code>; it never moves. A breaking change would come as
          <code>@shiplet-v2</code>, announced here. Repos still calling <code>@saas</code> keep working but get a warning in each run:
          change it to <code>@shiplet-v1</code>.</p>
        <p className="hint" id="runs"><b>Overlapping runs.</b> A new push to a pull request cancels that pull request&apos;s run still in
          progress, so only the newest commit is built. Pushes to a branch never cancel each other: they queue, and each commit deploys
          in order. Closing a pull request doesn&apos;t cancel its running deploy either: the removal waits for it, then removes the
          preview. Deploys to one environment never run at the same time.</p>
      </section>

      <section id="pr"><h2>3. Open a pull request</h2>
        <p>Commit, push, open a pull request. The workflow asks Shiplet whether to deploy, builds your image, and Shiplet&apos;s agent on
          the server runs it. Within a few minutes a comment on the pull request links the preview, or explains what failed. Every
          push updates it; closing the pull request removes the preview and its database.</p>
        <p>No repository variables or secrets: GitHub signs a short-lived token saying which repository is asking, and Shiplet only
          accepts it for the project registered with that repository.</p>
      </section>

      <section id="infra-yml"><h2>infra.yml</h2>
        <table className="docs-table"><tbody>
          <tr><td><code>name</code></td><td>The app name, the same as the project in Shiplet.</td></tr>
          <tr><td><code>services.&lt;name&gt;</code></td><td>One entry per container. A service called <code>app</code> or <code>web</code> gets
            the plain address (<code>my-shop.…</code>, previews <code>my-shop-pr-12.…</code>); others get <code>&lt;service&gt;-my-shop.…</code>.</td></tr>
          <tr><td><code>image</code></td><td>Where the image is pushed, without a tag: <code>ghcr.io/&lt;owner&gt;/&lt;name&gt;</code>,
            or any registry (<a href="#registries">other registries</a>). Private is fine.</td></tr>
          <tr><td><code>build</code></td><td>Optional, default <code>true</code>. <code>build: false</code> when your own CI already builds this
            image, so it isn&apos;t built twice. Your CI must push <code>&lt;image&gt;:sha-&lt;first 12 characters of the commit&gt;</code> and
            label it <code>org.opencontainers.image.revision=&lt;commit&gt;</code> (<code>docker/metadata-action</code> does both). On a pull
            request the commit is its head (<code>github.event.pull_request.head.sha</code>), not GitHub&apos;s merge commit. The Shiplet run
            waits up to 40 minutes for that image and refuses one whose label names another commit, so a preview always runs the code
            under review. <a href="#own-workflow">Your own workflow</a> is the other way to build once.</td></tr>
          <tr><td><code>build_context</code>, <code>dockerfile</code></td><td>Optional: build from a folder (default the repo root,
            with <code>Dockerfile</code> in it).</td></tr>
          <tr><td><code>build_secrets</code></td><td>Optional: names of repository secrets the image build may read, for example a token
            to download a private package: <code>build_secrets: [NPM_TOKEN]</code>, used in the Dockerfile as
            <code>RUN --mount=type=secret,id=NPM_TOKEN</code>. Never stored in the image or the log. Add
            <code>secrets: inherit</code> under the Shiplet job in <code>.github/workflows/shiplet.yml</code>.</td></tr>
          <tr><td><code>port</code></td><td>The port the app listens on; it also gets <code>$PORT</code>.</td></tr>
          <tr><td><code>health_path</code></td><td>Checked after each rollout; answer 200 when ready. Production rolls back if the new
            version isn&apos;t healthy.</td></tr>
          <tr><td><code>required_env</code></td><td>Variables the app can&apos;t start without: a deploy missing one stops before changing
            anything, and says which. Database URLs Shiplet injects count, so <code>required_env: [DATABASE_URL]</code> passes once the
            database exists and stops the deploy while it doesn&apos;t.</td></tr>
          <tr><td><code>databases</code></td><td><code>- inject_as: DATABASE_URL</code> gives the service a Postgres database per
            environment, and <code>DATABASE_POOL_SIZE</code> beside it (<a href="#databases">connection caps</a>).
            <code>auto_create: [preview]</code> makes one for every pull request (also <code>develop</code>, <code>staging</code>; never
            production). <code>scrub_file</code> and <code>check_file</code>: <a href="#cleaning-sql">cleaning SQL from the repo</a>.</td></tr>
          <tr><td><code>migrate</code></td><td><code>service</code> (default: the last service listed) and <code>cmd</code>: run before each
            rollout, e.g. your migrations. It runs in a one-off container of that service&apos;s new image, through <code>sh -c</code> (the
            image needs a shell), in the image&apos;s <code>WORKDIR</code>, with the service&apos;s variables and database URLs. It&apos;s
            skipped while the service has no database yet. If it fails, the deploy stops before the rollout, so the old version
            keeps running (on a database your migration may have partly changed: write migrations that can run again).</td></tr>
          <tr><td><code>check</code></td><td>Optional: a command run after each preview deploy (e.g. end-to-end tests); its result is
            on the pull request.</td></tr>
        </tbody></table>
      </section>

      <section id="dockerfile"><h2>Dockerfile</h2>
        <p>Any Dockerfile that runs your app on <code>port</code> works. A Node example:</p>
        <pre>{`FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.js"]`}</pre>
        <p className="hint">Python: <code>FROM python:3.12-slim</code>, <code>pip install -r requirements.txt</code>, and start a server such
          as <code>gunicorn -b 0.0.0.0:$PORT app:app</code>. A static site: build it, then serve it with nginx.</p>
      </section>

      <section id="registries"><h2>Other registries</h2>
        <p>Images can live anywhere: set <code>image:</code> in infra.yml to where they go, e.g. <code>you/my-shop</code> on Docker Hub,
          <code>registry.gitlab.com/you/my-shop</code>, or your own registry host.</p>
        <ul>
          <li><b>Pushing</b> (the build): GitHub&apos;s registry needs nothing. For any other, add two repository secrets with a token that
            can push, and pass them to the Shiplet workflow:
            <pre>{fill(SHIPLET_OTHER_REGISTRY, ex)}</pre></li>
          <li><b>Pulling</b> (your server): a public image needs nothing. A private one outside GitHub needs a read-only login in Shiplet:
            project → Settings → <b>Private registry</b>. It&apos;s encrypted in your browser for your server alone.</li>
        </ul>
      </section>

      <section id="tags"><h2>Image tags</h2>
        <p>Shiplet&apos;s build pushes one tag per commit to each service&apos;s <code>image</code>: <code>sha-</code> and the first 12
          characters of the commit (a pull request&apos;s head commit). Nothing else: no <code>latest</code>, no branch names. Its build
          cache lives in GitHub Actions&apos; cache, not in your registry. If your own CI pushes to the same image, use other tags, or let
          your CI build it and set <code>build: false</code>. Your server deploys exactly that tag and never pulls anything else.</p>
      </section>

      <section id="own-workflow"><h2>Your own workflow</h2>
        <p>The Shiplet workflow is a convenience, not a requirement. Build however you like (your Dockerfile, build tool, registry,
          tests) and use Shiplet&apos;s two steps around it: <b>plan</b> (should this run deploy, and where) and <b>deploy</b>. The one rule:
          push the image named in infra.yml, tagged with the tag you hand to the deploy (letters, digits, <code>. _ -</code>).</p>
        <pre>{fill(OWN_WORKFLOW_YML, ex)}</pre>
        <p className="hint">Deploys must come from GitHub Actions: GitHub&apos;s signed identity token is how Shiplet knows which repository is
          asking, so no secret is ever shared with it. Other CI systems can build and push, then trigger a small Actions workflow
          like the one above to deploy.</p>
      </section>

      <section id="deploys"><h2>What deploys</h2>
        <p>Each project chooses (project → Settings → What deploys): which branch feeds <b>production</b>, optionally <b>staging</b> and
          <b>develop</b>, and whether pull requests get <b>previews</b>. Pushes to any other branch are ignored in a few seconds, without
          building. An environment only accepts deploys from its own branch, and a pull request only its own preview.</p>
      </section>

      <section id="variables"><h2>Variables and secrets</h2>
        <p>Project → Variables. Choose where a value applies: previews, staging, develop, production, all environments, or one pull
          request only (to try a value without touching the others; it&apos;s removed with the preview). Secrets are encrypted in your
          browser for your server alone: nobody can read them back in Shiplet. Previews never receive production or
          all-environment values. Redeploy an environment to apply a change.</p>
        <p>Many at once: <b>Paste several at once</b> takes the lines of a <code>.env</code> file, <code>NAME=value</code> each. Names
          that look private (keys, tokens, passwords) are marked secret; check the list, then save: all of them or none.
          Values that aren&apos;t secret can also live in the repo, one <code>NAME=value</code> per line, in
          <code>.infradeploy/env/</code>: <code>common.env</code>, <code>&lt;environment&gt;.env</code> or
          <code>&lt;environment&gt;.&lt;service&gt;.env</code> (for example <code>preview.api.env</code>). A value set here wins over
          the file. Never put a secret in those files: they&apos;re in git.</p>
      </section>

      <section id="logs"><h2>Logs</h2>
        <p>Project → Environments → <b>Logs</b> on an environment: the last lines its containers wrote (100, 300 or 1000 each),
          fetched from your server when you ask. Values of your variables and database passwords are blanked on the server
          before the lines leave it. Previews, develop and staging: maintainers. Production: admins. Only the newest request
          is kept. Needs agent 0.5.1 or later (<code>sudo infra-agent-update</code>).</p>
        <p>When a deploy fails, your server also saves what the app printed at that moment (300 lines per container, secrets
          blanked) with that deploy, for 3 days, so you can still read it after the preview is gone: the Logs page lists recent
          failed deploys, and each one&apos;s page shows the output. Same readers as above. Needs agent 0.6.1.</p>
      </section>

      <section id="databases"><h2>Databases</h2>
        <p>Postgres 16 on your server, one database per declared database and environment, each with its own user.</p>
        <p><b>Where each environment&apos;s database comes from.</b> Previews: created on deploy (<code>auto_create: [preview]</code>, on by
          default in project → Databases). Develop and staging: the same, if you add them to <code>auto_create</code> or tick them in
          project → Databases; otherwise create them there (maintainers). Production: never created by a deploy; an admin creates it
          in project → Databases, or you point <code>DATABASE_URL</code> at an outside database with a production variable (a
          variable with the same name wins over the injected one). Until a database exists, its URL isn&apos;t injected.</p>
        <p><b>Preview data</b> (project → Databases → Preview data, maintainers; from production, admins) is what new previews start
          with: empty, a copy of another environment, a dump file or a Postgres URL. It is set in the dashboard, not in infra.yml,
          because it names where real data lives. It&apos;s copied into a scratch database, cleaned with your <b>clean-up SQL</b>, and
          tested with your <b>check SQL</b>, which must return no rows; only then does it replace what previews start from, and a
          failure leaves the previous version in place. The clean-up SQL runs as one transaction (all of it or none), as the
          database&apos;s owner; the check runs after it. A copy of production must be cleaned. Real production data never reaches a
          preview any other way. The SQL itself can live in your repo: see below.</p>
        <p><b>Size and connections.</b> Each preview database is limited in size (2 GB by default): past it, it turns read-only until
          reset. Connections are capped per database: 5 in a preview, 10 in develop, 20 in staging, none in production. Next to each
          URL Shiplet injects a pool size that fits, named after it (<code>DATABASE_URL</code> → <code>DATABASE_POOL_SIZE</code>):
          3, 8 and 18, and 20 in production, leaving room for migrations. Use it for your pool (node-postgres:{" "}
          <code>max: Number(process.env.DATABASE_POOL_SIZE)</code>; Prisma: append <code>?connection_limit=</code> with it to the URL
          in your start script). Two services sharing one database share the cap. A bigger pool fails with &quot;too many
          connections&quot; under load. Shiplet doesn&apos;t add it to the URL itself: only Prisma understands that option, and other
          Postgres clients refuse a URL with options they don&apos;t know.</p>
      </section>

      <section id="cleaning-sql"><h2>Cleaning SQL from the repo</h2>
        <p>Keep the clean-up and check SQL in your repo, so every change is reviewed in a pull request:</p>
        <pre>{`databases:
  - inject_as: DATABASE_URL
    auto_create: [preview]
    scrub_file: .infradeploy/seed/scrub.sql   # clean-up: runs on the copy, as one transaction
    check_file: .infradeploy/seed/check.sql   # must return no rows`}</pre>
        <p>This SQL is what keeps real people&apos;s data out of previews, so a pull request can&apos;t change what&apos;s used. Shiplet
          reads the files only from the branch that feeds production (or staging, then develop, if nothing does), when a push there
          runs the workflow. A new version is shown in project → Databases and is <b>not used until an admin approves it</b>; until
          then the approved one is. Removing the files from infra.yml waits for approval the same way. Once approved, the repo&apos;s
          SQL replaces the dashboard&apos;s for that database; <b>Build again now</b> applies it to new previews.</p>
      </section>

      <section id="access"><h2>Who can open previews</h2>
        <p>Previews sit behind Shiplet sign-in: everyone in the organization, or only chosen groups. For people outside it, create an
          expiring <b>share link</b>; for scripts and test runners, an <b>access token</b> sent as the <code>X-Preview-Token</code>
          header. Both under project → Access, and both can be withdrawn at any time.</p>
        <p>Whether an environment asks for sign-in at all comes from <code>infra.yml</code> (<code>environments.preview.auth</code>, per
          service too). Admins have the last word on previews: <b>Previews always need sign-in</b> keeps it on whatever a pull
          request&apos;s <code>infra.yml</code> says (from each preview&apos;s next deploy), and <b>Open a preview to everyone</b> removes
          sign-in from one pull request&apos;s preview for 1 hour to 7 days. It closes by itself; never production.</p>
      </section>

      <section id="agents"><h2>Coding agents</h2>
        <p>Shiplet is built for pull requests written by agents: the PR comment tells an agent whether its change runs, and if not,
          why (secrets removed), so it can fix it without you copying logs. The installer adds this to <code>AGENTS.md</code>:</p>
        <pre>{fill(AGENTS_MD, ex)}</pre>
      </section>

      <section id="trouble"><h2>When something fails</h2>
        <table className="docs-table"><tbody>
          <tr><td>&quot;no Shiplet project for … with app …&quot;</td><td>The project&apos;s app name or repository in Shiplet doesn&apos;t match
            <code>name:</code> in infra.yml or the GitHub repository. Fix either one.</td></tr>
          <tr><td>&quot;branch … isn&apos;t tracked&quot;</td><td>Expected for feature branches. To deploy it, add it under Settings → What deploys.</td></tr>
          <tr><td>The build can&apos;t push the image</td><td>GitHub → Settings → Actions → General → Workflow permissions: read and write. In an
            organization, its package settings must let repositories create packages.</td></tr>
          <tr><td>&quot;missing required variables&quot;</td><td>Set them in Variables for that environment, then push again or Redeploy.</td></tr>
          <tr><td>Unhealthy after deploy</td><td>The app must listen on <code>port</code> (or <code>$PORT</code>) on all interfaces
            (<code>0.0.0.0</code>), and <code>health_path</code> must answer 200.</td></tr>
          <tr><td>Nothing happens on a pull request from a fork</td><td>By design: GitHub doesn&apos;t give forks the identity token, so their
            code never reaches your server.</td></tr>
        </tbody></table>
        <p className="hint">Every job&apos;s full server output is in Shiplet under the project&apos;s Activity tab.</p>
      </section>

      <footer className="l-foot"><p>Shiplet. Questions: ask the person who invited you{process.env.SITE_CONTACT ? <>, or write to <a href={`mailto:${process.env.SITE_CONTACT}`}>{process.env.SITE_CONTACT}</a></> : null}.</p></footer>
    </div>
  );
}
