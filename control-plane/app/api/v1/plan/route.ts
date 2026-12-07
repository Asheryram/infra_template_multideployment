// POST /api/v1/plan — asked by an app repo's workflow BEFORE it builds anything: "should this run deploy, and where?"
// Auth: GitHub Actions OIDC token. Body: {project}. → 200 {deploy: true, env} or {deploy: false, reason}.
// The answer comes from the project's tracked branches and preview setting, judged by the token's signed ref, so a
// push to an untracked branch skips in seconds instead of building an image nobody will run.
import { q } from "@/lib/db";
import { json, UUID } from "@/lib/http";
import { verifyRepoToken } from "@/lib/oidc";
import { plan, type Project } from "@/lib/rules";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let who;
  try { who = await verifyRepoToken(req.headers.get("authorization")); } catch { return json(401, { error: "unauthorized" }); }
  let body: { project?: string };
  try { body = JSON.parse((await req.text()).slice(0, 4096)); } catch { return json(400, { error: "bad json" }); }
  if (!UUID.test(body.project ?? "")) return json(400, { error: "project must be the project id from the dashboard" });
  const [p] = await q<Project & { suspended: boolean }>(
    `SELECT p.app, p.repo, p.prod_branch, p.staging_branch, p.develop_branch, p.previews, o.suspended_at IS NOT NULL AS suspended
       FROM projects p JOIN organizations o ON o.id = p.org_id WHERE p.id = $1`, [body.project]);
  if (!p || p.repo.toLowerCase() !== who.repository.toLowerCase()) return json(403, { error: "this project is not registered for this repository" });
  if (p.suspended) return json(403, { error: "this project's organization is suspended" });
  return json(200, plan(p, who.ref));
}
