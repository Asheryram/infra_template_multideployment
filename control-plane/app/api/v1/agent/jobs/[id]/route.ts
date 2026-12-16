// POST /api/v1/agent/jobs/:id {status?, output, url?, urls?, result?, app_logs?} — progress or result from the agent that claimed it.
import { audit } from "@/lib/db";
import { agentServer, reportJob } from "@/lib/jobs";
import { json, UUID } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const server = await agentServer(req.headers.get("authorization"));
  if (!server) return json(401, { error: "unauthorized" });
  if (!UUID.test(id)) return json(404, { error: "not found" });
  let b: { status?: string; output?: string; url?: string; urls?: string; result?: unknown; app_logs?: unknown };
  try { b = await req.json(); } catch { return json(400, { error: "bad json" }); }
  if (b.status && !["running", "succeeded", "failed"].includes(b.status)) return json(400, { error: "bad status" });
  if (!(await reportJob(server.id, id, b))) return json(409, { error: "job is not running on this server" });
  if (b.status === "succeeded" || b.status === "failed") await audit(`agent:${server.name}`, `job:${b.status}`, id);
  return json(200, { ok: true });
}
