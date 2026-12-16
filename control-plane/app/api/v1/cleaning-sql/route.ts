// POST /api/v1/cleaning-sql — the workflow sends the cleaning SQL files named in infra.yml (databases[].scrub_file and
// check_file), only from the branch that feeds production (lib/repo-sql.ts says why). Auth: GitHub Actions OIDC token.
// Body: {project} or {app}, files: [{db: "<service>:<VARIABLE>", scrub_file, check_file, scrub, check}].
// → 200 {waiting: [db…]}: the databases whose new SQL waits for an admin's approval in the dashboard.
import { json } from "@/lib/http";
import { verifyRepoToken } from "@/lib/oidc";
import { projectForRepo } from "@/lib/repo-project";
import { parseFiles, receiveRepoSql, sqlBranch } from "@/lib/repo-sql";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let who;
  try { who = await verifyRepoToken(req.headers.get("authorization")); } catch { return json(401, { error: "unauthorized" }); }
  let body: { project?: string; app?: string; files?: unknown };
  try { body = JSON.parse((await req.text()).slice(0, 4_500_000)); } catch { return json(400, { error: "bad json" }); }
  const p = await projectForRepo(who.repository, body);
  if (Array.isArray(p)) return json(p[0], { error: p[1] });
  if (p.suspended) return json(403, { error: "this project's organization is suspended" });
  const branch = sqlBranch(p);
  if (!branch || who.ref !== `refs/heads/${branch}`)
    return json(403, { error: `cleaning SQL is only read from ${branch ? `the ${branch} branch` : "a tracked branch"}, not ${who.ref}` });
  const files = parseFiles(body);
  if (typeof files === "string") return json(400, { error: files });
  const waiting = await receiveRepoSql(p.id, p.org_id, who.sha, files);
  return json(200, { waiting });
}
