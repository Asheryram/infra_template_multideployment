// The same request rules the server-side webhook enforces (platform/console/console.py → webhook()), checked here
// first so a bad request never reaches an agent. The agent checks the shape again before running anything.
//
// What deploys where is the project's choice in the dashboard (migration 011): each long-lived environment follows
// one branch, previews are on or off, and every other branch is ignored. Judged by the git ref in GitHub's signed
// OIDC token, never by the request body.
export const NAME = /^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/;
export const TAG = /^[A-Za-z0-9._-]{1,64}$/;
export const BRANCH = /^[A-Za-z0-9._/-]{0,200}$/;
export const TRACKED = /^[A-Za-z0-9._/-]{1,200}$/;
export const COMMIT = /^[0-9a-fA-F]{0,64}$/;
export const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const BUNDLE_MAX = 256 * 1024;   // base64 of a tar.gz of .infradeploy

export function envClass(env: string) {
  if (env.startsWith("pr-")) return "preview";
  return ["prod", "staging", "develop"].includes(env) ? env : "preview";
}

export type DeployRequest = { action: string; env: string; tag?: string; branch?: string; commit?: string; bundle?: string };
export type Project = { app: string; repo: string; prod_branch: string; staging_branch: string; develop_branch: string; previews: boolean };

const LONG_LIVED = ["prod", "staging", "develop"] as const;
const branchOf = (p: Project, env: string) =>
  env === "prod" ? p.prod_branch : env === "staging" ? p.staging_branch : env === "develop" ? p.develop_branch : "";
const pullNumber = (ref: string) => ref.match(/^refs\/pull\/([1-9][0-9]{0,6})\/(merge|head)$/)?.[1] ?? null;

/** What a run with this signed ref should do: deploy to an environment, or nothing (and why). */
export function plan(p: Project, ref: string): { deploy: true; env: string } | { deploy: false; reason: string } {
  const n = pullNumber(ref);
  if (n) return p.previews ? { deploy: true, env: `pr-${n}` } : { deploy: false, reason: `previews are off for ${p.app}` };
  const branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
  if (!branch) return { deploy: false, reason: `${ref || "this ref"} is not a branch or pull request` };
  const env = LONG_LIVED.find((e) => branchOf(p, e) === branch);
  return env ? { deploy: true, env } : { deploy: false, reason: `branch ${branch} isn't tracked by ${p.app}` };
}

/** → null when allowed, else [http status, reason]. `ref` is the OIDC token's git ref. */
export function checkRequest(p: Project, body: DeployRequest, ref: string): [number, string] | null {
  const { action, env = "", tag = "", branch = "", commit = "" } = body;
  if (!NAME.test(env)) return [400, "bad env"];
  if (!BRANCH.test(branch) || !COMMIT.test(commit)) return [400, "bad branch or commit"];
  if (action === "deploy") {
    if (!TAG.test(tag)) return [400, "bad tag"];
    if (!body.bundle || body.bundle.length > BUNDLE_MAX || !/^[A-Za-z0-9+/=]+$/.test(body.bundle)) return [400, "bundle missing, too large or not base64"];
    const want = plan(p, ref);
    if (!want.deploy) return [403, want.reason];
    // a pull request deploys only its own preview; a branch only the environment that follows it
    if (want.env !== env) return [403, `${ref} deploys ${want.env}, not ${env}`];
  } else if (action === "destroy") {
    if (!/^pr-[1-9][0-9]{0,6}$/.test(env)) return [403, "only preview environments can be destroyed by a workflow"];
    const n = pullNumber(ref);
    if (n && `pr-${n}` !== env) return [403, `pull request #${n} can only remove its own preview`];
  } else return [400, "action must be deploy or destroy"];
  return null;
}

/** Validates a project's tracking settings: → null, or the problem in words. */
export function checkTracking(t: { prod_branch: string; staging_branch: string; develop_branch: string }) {
  const set = [t.prod_branch, t.staging_branch, t.develop_branch].filter(Boolean);
  for (const b of set) if (!TRACKED.test(b) || b.startsWith("/") || b.endsWith("/") || b.includes("..")) return `"${b}" isn't a valid branch name`;
  if (new Set(set).size !== set.length) return "each environment needs its own branch";
  return null;
}
