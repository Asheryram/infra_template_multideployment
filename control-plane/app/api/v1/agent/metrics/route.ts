// POST /api/v1/agent/metrics — an agent's readings of its server (every two minutes). Only the latest is kept.
import { agentServer } from "@/lib/jobs";
import { json } from "@/lib/http";
import { saveMetrics } from "@/lib/metrics";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const server = await agentServer(req.headers.get("authorization"), req.headers.get("x-agent-version") ?? "");
  if (!server) return json(401, { error: "unauthorized" });
  const raw = await req.text();
  if (raw.length > 512 * 1024) return json(413, { error: "too large" });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json(400, { error: "bad json" }); }
  await saveMetrics(server.id, body);
  return new Response(null, { status: 204 });
}
