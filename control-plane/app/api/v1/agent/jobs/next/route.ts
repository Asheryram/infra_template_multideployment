// POST /api/v1/agent/jobs/next — the agent asks for the next job of its own server.
// The agent only ever makes outbound HTTPS requests: customers open no port for us.
//
// Agents from 0.6.0 send `X-Agent-Poll: short`: they get an answer at once (200 with a job, or 204 with Retry-After)
// and wait between asks themselves. On Vercel Fluid compute an open request is billed for its whole length, so the old
// 25 s hold kept one function running around the clock per control plane (about 48 GB-hrs of provisioned memory a
// day at 2 GB, which uses up the Hobby allowance in about a week). Older agents ask again the moment a poll ends, so
// they keep the long poll until they are updated: answering them at once would turn each into a tight loop.
import { agentServer, claimJob, failStale } from "@/lib/jobs";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Seconds a short-polling agent waits after an empty answer. */
function pollSeconds(raw = process.env.AGENT_POLL_SECONDS) {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) && n >= 2 && n <= 60 ? n : 10;
}

export async function POST(req: Request) {
  const server = await agentServer(req.headers.get("authorization"), req.headers.get("x-agent-version") ?? "");
  if (!server) return json(401, { error: "unauthorized" });
  await failStale(server.id);

  if (req.headers.get("x-agent-poll") === "short") {
    const job = await claimJob(server.id);
    if (job) return json(200, { job });
    return new Response(null, { status: 204, headers: { "Retry-After": String(pollSeconds()) } });
  }

  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline && !req.signal.aborted) {
    const job = await claimJob(server.id);
    if (job) return json(200, { job });
    await new Promise((r) => setTimeout(r, 1500));
  }
  return new Response(null, { status: 204 });
}
