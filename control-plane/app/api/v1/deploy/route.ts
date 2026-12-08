// POST /api/v1/deploy — called by an app repo's workflow (.github/workflows/deploy-saas.yml).
// Auth: GitHub Actions OIDC token (Authorization: Bearer …). Body: {project | app, action, env, tag, branch, commit, bundle,
// pull_token?} — pull_token: the run's own GitHub token, so the server can pull a private image for this deploy only.
// → 202 {job}. The repo in the signed token must be the project's repo; nothing in the body can change that.
import { audit, q } from "@/lib/db";
import { json } from "@/lib/http";
import { verifyRepoToken } from "@/lib/oidc";
import { checkRequest, type DeployRequest } from "@/lib/rules";
import { cpUrl } from "@/lib/starter";
import { projectForRepo, pullToken } from "@/lib/repo-project";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let who;
  try {
    who = await verifyRepoToken(req.headers.get("authorization"));
  } catch {
    return json(401, { error: "unauthorized" });   // one answer for every auth failure
  }
  const raw = await req.text();
  if (raw.length > 400 * 1024) return json(413, { error: "request too large" });
  let body: DeployRequest & { project?: string; app?: string; pull_token?: string };
  try { body = JSON.parse(raw); } catch { return json(400, { error: "bad json" }); }
  const found = await projectForRepo(who.repository, body);
  if (Array.isArray(found)) {
    await audit(`repo:${who.repository}`, "deploy:REJECTED", found[1]);
    return json(found[0], { error: found[1] });
  }
  const p = found;
  if (p.suspended) {
    await audit(`repo:${who.repository}`, "deploy:REJECTED", `${p.app}: organization suspended`, p.org_id);
    return json(403, { error: "this project's organization is suspended" });
  }
  const problem = checkRequest(p, body, who.ref);
  if (problem) {
    await audit(`repo:${who.repository}`, "deploy:REJECTED", problem[1]);
    return json(problem[0], { error: problem[1] });
  }
  const branch = body.branch || who.ref.replace(/^refs\/heads\//, "");
  const [job] = await q<{ id: string }>(
    `INSERT INTO jobs (project_id, server_id, action, env, tag, branch, commit_sha, bundle, requested_by, pull_token)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [p.id, p.server_id, body.action, body.env, body.tag ?? "", branch, body.commit || who.sha, body.action === "deploy" ? body.bundle : null,
     `repo:${who.repository}`, body.action === "deploy" ? pullToken(body.pull_token) : null]);
  await audit(`repo:${who.repository}`, `deploy:${body.action}`, `${p.app}/${body.env} tag=${body.tag ?? ""} job=${job.id} actor=${who.actor}`, p.org_id);
  // where people (and agents with a dashboard login) read this environment's app output; goes on the PR comment.
  // A convenience only: it can never fail the deploy, which is already queued.
  let logs = "";
  try {
    const [o] = await q<{ slug: string }>("SELECT slug FROM organizations WHERE id = $1", [p.org_id]);
    if (o) logs = `${cpUrl()}/o/${o.slug}/projects/${p.id}/logs?env=${encodeURIComponent(body.env)}`;
  } catch (e) { console.error("deploy: no logs link", e); }
  return json(202, { job: job.id, project: p.id, logs });
}
