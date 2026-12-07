// POST /api/v1/deploy — called by an app repo's workflow (.github/workflows/deploy-saas.yml).
// Auth: GitHub Actions OIDC token (Authorization: Bearer …). Body: {project, action, env, tag, branch, commit, bundle}.
// → 202 {job}. The repo in the signed token must be the project's repo; nothing in the body can change that.
import { audit, q } from "@/lib/db";
import { json, UUID } from "@/lib/http";
import { verifyRepoToken } from "@/lib/oidc";
import { checkRequest, type DeployRequest, type Project } from "@/lib/rules";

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
  let body: DeployRequest & { project?: string };
  try { body = JSON.parse(raw); } catch { return json(400, { error: "bad json" }); }
  if (!UUID.test(body.project ?? "")) return json(400, { error: "project must be the project id from the dashboard" });

  const [p] = await q<Project & { id: string; server_id: string; org_id: string; suspended: boolean }>(
    `SELECT p.id, p.server_id, p.app, p.repo, p.prod_branch, p.staging_branch, p.develop_branch, p.previews, p.org_id, o.suspended_at IS NOT NULL AS suspended
       FROM projects p JOIN organizations o ON o.id = p.org_id WHERE p.id = $1`, [body.project]);
  if (!p || p.repo.toLowerCase() !== who.repository.toLowerCase()) {
    await audit(`repo:${who.repository}`, "deploy:REJECTED", `project ${body.project} is not registered for this repo`);
    return json(403, { error: "this project is not registered for this repository" });
  }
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
    `INSERT INTO jobs (project_id, server_id, action, env, tag, branch, commit_sha, bundle, requested_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [p.id, p.server_id, body.action, body.env, body.tag ?? "", branch, body.commit || who.sha, body.action === "deploy" ? body.bundle : null,
     `repo:${who.repository}`]);
  await audit(`repo:${who.repository}`, `deploy:${body.action}`, `${p.app}/${body.env} tag=${body.tag ?? ""} job=${job.id} actor=${who.actor}`, p.org_id);
  return json(202, { job: job.id });
}
