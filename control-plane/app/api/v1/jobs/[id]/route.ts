// GET /api/v1/jobs/:id — the workflow polls its job. Same OIDC auth; only the repo that created the job may read it.
import { q } from "@/lib/db";
import { json, UUID } from "@/lib/http";
import { verifyRepoToken } from "@/lib/oidc";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let who;
  try { who = await verifyRepoToken(req.headers.get("authorization")); } catch { return json(401, { error: "unauthorized" }); }
  if (!UUID.test(id)) return json(404, { error: "not found" });
  const [j] = await q<{ repo: string; status: string; output: string; url: string; urls: string; action: string; env: string }>(
    `SELECT p.repo, j.status, j.output, j.url, j.urls, j.action, j.env FROM jobs j JOIN projects p ON p.id = j.project_id WHERE j.id = $1`, [id]);
  if (!j || j.repo.toLowerCase() !== who.repository.toLowerCase()) return json(404, { error: "not found" });
  const { repo: _repo, ...out } = j;
  return json(200, out);
}
