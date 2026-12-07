import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { IntroVideo } from "./intro-video";

export const metadata = {
  title: "Shiplet: a running app for every pull request, on your own server",
  description: "Every pull request becomes a running app with its own database, on your server. Built for reviewing what coding agents ship.",
};

// Who runs this deployment and how to reach them (Vercel env: SITE_OPERATOR, SITE_CONTACT). Shown on the public page so
// visitors, and the scanners that protect them, can see who is behind it.
const OPERATOR = process.env.SITE_OPERATOR ?? "";
const CONTACT = process.env.SITE_CONTACT ?? "";

function SignIn({ label = "Sign in with GitHub" }: { label?: string }) {
  return (
    <form action={async () => { "use server"; await signIn("github", { redirectTo: "/dashboard" }); }}>
      <button type="submit" className="gh">
        <svg aria-hidden="true" viewBox="0 0 16 16" width="18" height="18"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>
        {label}
      </button>
    </form>
  );
}

/** Shiplet's own deploy card for a pull request, turning from deploying to ready. Deliberately in Shiplet's style,
 *  not a copy of GitHub's interface: a look-alike of another site next to a sign-in button reads as phishing. */
function PullRequest() {
  return (
    <figure className="pr" aria-label="Example: a pull request opened by a coding agent gets its own preview">
      <div className="pr-head">
        <span className="pr-state">pr-42</span>
        <b>Add saved carts for signed-in users</b>
        <p>Pull request #42 by a coding agent, 3 files changed</p>
      </div>
      <div className="pr-comment">
        <div className="pr-who"><span className="pr-avatar" aria-hidden="true" />Shiplet <span>preview</span></div>
        <div className="pr-status">
          <span className="pending">Deploying preview: building image, creating database from your seed data…</span>
          <span className="ready">Preview ready: <code>shop</code></span>
        </div>
        <table>
          <tbody>
            <tr><td>app</td><td><code>https://shop-pr-42.example.com</code></td></tr>
            <tr><td>database</td><td><code>copy of staging, emails scrubbed</code></td></tr>
            <tr><td>check</td><td><span className="pass">end-to-end tests passed</span></td></tr>
          </tbody>
        </table>
        <p className="pr-foot">Members of your team sign in to open it. Removed when the pull request closes.</p>
      </div>
    </figure>
  );
}

export default async function Home() {
  if (await auth()) redirect("/dashboard");
  return (
    <div className="landing">
      <header className="l-top">
        <span className="l-mark brand"><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" className="brand-bg" /><path d="M9 19.5 16 9l7 10.5" className="brand-bow" /><path d="M7 23.5c3 0 3-1.6 6-1.6s3 1.6 6 1.6 3-1.6 6-1.6" className="brand-wave" /></svg><span>Shiplet</span></span>
      </header>

      <section className="l-hero">
        <div className="l-copy">
          <h1>Open a pull request. Get a running app to try.</h1>
          <p className="l-lead">Every pull request is deployed to its own address on <em>your</em> server, with its own database
            filled from data you choose. Your coding agents open the PRs; you click the link, use the change, and merge
            when it works.</p>
          <SignIn />
          <p className="l-note">Access is by invitation: your administrator adds your GitHub username to your team.
            {" "}<a href="/docs">Read the guide</a>.</p>
        </div>
        <PullRequest />
      </section>

      <section className="l-film" aria-labelledby="l-film-title">
        <h2 id="l-film-title">What makes it different, in 30 seconds</h2>
        <div className="l-film-frame"><IntroVideo /></div>
        <ol id="l-film-words" className="sr-only">
          <li>An agent opens a pull request; Shiplet deploys it and posts the preview link.</li>
          <li>Every pull request gets its own app and its own database.</li>
          <li>It runs on your server: the agent only calls out, no ports are opened.</li>
          <li>No secrets to copy: GitHub vouches for your repository.</li>
          <li>Preview data is shaped like production, cleaned by your SQL: never real people.</li>
          <li>When a deploy fails, the reason goes back to the pull request and the agent fixes it.</li>
        </ol>
      </section>

      <section className="l-why">
        <h2>Why it suits agent-driven work</h2>
        <ul>
          <li><h3>Review the running thing, not just the diff</h3>
            <p>An agent can write a hundred lines that look right. Each PR gets a live link within minutes, so you check the
              behaviour itself, on a phone if you like.</p></li>
          <li><h3>Realistic data, never real people</h3>
            <p>Preview databases start from a copy of staging, a dump file, a link or a Postgres database, after your clean-up
              SQL has replaced personal data and a check query has confirmed it.</p></li>
          <li><h3>Agents can't reach production</h3>
            <p>Code from a pull request never sees production secrets or databases, and production only deploys from your main
              branch. Secrets are encrypted in your browser; even this dashboard can't read them back.</p></li>
          <li><h3>Failures go back to the agent</h3>
            <p>When a deploy or check fails, the reason is posted on the pull request, with secrets removed, so the agent can read
              it and push a fix without you copying logs around.</p></li>
        </ul>
      </section>

      <section className="l-how">
        <h2>How it works</h2>
        <ol>
          <li><span><b>Connect a server.</b> Any Linux VPS. One command installs an agent that only makes outgoing connections,
            so you open no ports for us.</span></li>
          <li><span><b>Add a repository.</b> Two settings in GitHub, no passwords: GitHub itself proves which repository is asking.</span></li>
          <li><span><b>Open a pull request.</b> The preview link appears on it. Close the PR and the preview and its database are removed.</span></li>
        </ol>
      </section>

      <section className="l-own">
        <h2>Your server, your data</h2>
        <p>Your code runs and your data lives on a machine you control. This dashboard coordinates: it queues deploys, keeps the
          list of who can do what, and records every action in your team&apos;s activity log.</p>
        <SignIn label="Sign in to your team" />
      </section>

      <footer className="l-foot">
        <p>Shiplet is a deployment dashboard{OPERATOR ? <> run by {OPERATOR}</> : null}. Sign-in goes through GitHub&apos;s own
          page; Shiplet never sees your GitHub password and only reads your public profile (name and username).
          {CONTACT ? <> Questions or a security report: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.</> : null}</p>
      </footer>
    </div>
  );
}
