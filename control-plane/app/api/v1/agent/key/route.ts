// POST /api/v1/agent/key {pem} — the agent publishes the public half of the key pair it generated on the server.
// Browsers seal secrets to this key; only that server can open them. Sent on every agent start (idempotent). A new
// key (server reinstalled) makes earlier secrets unreadable there: the dashboard flags them for re-entry.
import { audit, q } from "@/lib/db";
import { json } from "@/lib/http";
import { agentServer } from "@/lib/jobs";
import { keyIdFor } from "@/lib/vars";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const server = await agentServer(req.headers.get("authorization"), req.headers.get("x-agent-version") ?? "");
  if (!server) return json(401, { error: "unauthorized" });
  let k;
  try { k = keyIdFor(String((await req.json()).pem ?? "")); } catch (e) { return json(400, { error: (e as Error).message }); }
  const rows = await q<{ before: string | null }>(
    `UPDATE servers s SET enc_pubkey = $2, enc_key_id = $3 FROM (SELECT enc_key_id AS before FROM servers WHERE id = $1) old
      WHERE s.id = $1 AND s.enc_key_id IS DISTINCT FROM $3 RETURNING old.before`, [server.id, k.pem, k.id]);
  if (rows[0]) await audit(`agent:${server.name}`, rows[0].before ? "agent:new-encryption-key" : "agent:encryption-key",
    `${rows[0].before ?? "none"} → ${k.id}`, server.org_id);
  // the agent keeps its own server id: the preview gate only accepts passes addressed to this server
  return json(200, { key_id: k.id, server: server.id, name: server.name });
}
