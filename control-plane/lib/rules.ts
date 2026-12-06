// The same request rules the server-side webhook enforces (platform/console/console.py → webhook()), checked here
// first so a bad request never reaches an agent. The agent checks the shape again before running anything.
export const NAME = /^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/;
export const TAG = /^[A-Za-z0-9._-]{1,64}$/;
export const BRANCH = /^[A-Za-z0-9._/-]{0,200}$/;
export const COMMIT = /^[0-9a-fA-F]{0,64}$/;
export const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const BUNDLE_MAX = 256 * 1024;   // base64 of a tar.gz of .infradeploy

export function envClass(env: string) {
  if (env.startsWith("pr-")) return "preview";
  return ["prod", "staging", "develop"].includes(env) ? env : "preview";
}

export type DeployRequest = { action: string; env: string; tag?: string; branch?: string; commit?: string; bundle?: string };
export type Project = { app: string; repo: string; envs: string; prod_branch: string };

/** → null when allowed, else [http status, reason]. `ref` is the OIDC token's git ref. */
export function checkRequest(p: Project, body: DeployRequest, ref: string): [number, string] | null {
  const { action, env = "", tag = "", branch = "", commit = "" } = body;
  if (!NAME.test(env)) return [400, "bad env"];
  const allowed = p.envs.split(",").map((e) => e.trim()).filter(Boolean);
  if (!allowed.includes(envClass(env))) return [403, `environment ${env} is not allowed for ${p.app} (allowed: ${allowed.join(", ")})`];
  if (!BRANCH.test(branch) || !COMMIT.test(commit)) return [400, "bad branch or commit"];
  if (action === "deploy") {
    // prod: the branch is taken from the signed token, never from the request body
    if (env === "prod" && ref !== `refs/heads/${p.prod_branch}`) return [403, `prod deploys only from branch ${p.prod_branch}`];
    if (!TAG.test(tag)) return [400, "bad tag"];
    if (!body.bundle || body.bundle.length > BUNDLE_MAX || !/^[A-Za-z0-9+/=]+$/.test(body.bundle)) return [400, "bundle missing, too large or not base64"];
  } else if (action === "destroy") {
    if (!env.startsWith("pr-")) return [403, "only preview environments can be destroyed by a workflow"];
  } else return [400, "action must be deploy or destroy"];
  return null;
}
