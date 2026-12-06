// POST /api/v1/agent/jobs/next — the agent's long poll. Waits up to ~25 s for a job of its own server.
// The agent only ever makes outbound HTTPS requests: customers open no port for us.
import { agentServer, claimJob, failStale } from "@/lib/jobs";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const server = await agentServer(req.headers.get("authorization"), req.headers.get("x-agent-version") ?? "");
  if (!server) return json(401, { error: "unauthorized" });
  await failStale(server.id);
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline && !req.signal.aborted) {
    const job = await claimJob(server.id);
    if (job) return json(200, { job });
    await new Promise((r) => setTimeout(r, 1500));
  }
  return new Response(null, { status: 204 });
}
