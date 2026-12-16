// POST /api/v1/plan — asked by an app repo's workflow BEFORE it builds anything: "should this run deploy, and where?"
// Auth: GitHub Actions OIDC token. Body: {project} or {app} (the name in .infradeploy/infra.yml). → 200 {deploy: true, env} or {deploy: false, reason}, and send_sql.
// The answer comes from the project's tracked branches and preview setting, judged by the token's signed ref, so a
// push to an untracked branch skips in seconds instead of building an image nobody will run.
import { json } from "@/lib/http";
import { verifyRepoToken } from "@/lib/oidc";
import { plan } from "@/lib/rules";
import { projectForRepo } from "@/lib/repo-project";
import { sqlBranch } from "@/lib/repo-sql";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let who;
  try { who = await verifyRepoToken(req.headers.get("authorization")); } catch { return json(401, { error: "unauthorized" }); }
  let body: { project?: string; app?: string };
  try { body = JSON.parse((await req.text()).slice(0, 4096)); } catch { return json(400, { error: "bad json" }); }
  const p = await projectForRepo(who.repository, body);
  if (Array.isArray(p)) return json(p[0], { error: p[1] });
  if (p.suspended) return json(403, { error: "this project's organization is suspended" });
  // send_sql: this run is on the branch whose cleaning SQL files Shiplet reads (lib/repo-sql.ts)
  const branch = sqlBranch(p);
  return json(200, { ...plan(p, who.ref), project: p.id, send_sql: !!branch && who.ref === `refs/heads/${branch}` });
}
