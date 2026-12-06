// POST /api/v1/agent/enroll {token} — a new agent trades the one-time enrollment token from the dashboard for its
// permanent agent key. The key is returned once; we keep only its hash.
import { audit, q } from "@/lib/db";
import { json } from "@/lib/http";
import { newToken, sha256 } from "@/lib/secrets";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let token = "";
  try { token = String((await req.json()).token ?? ""); } catch { /* fall through */ }
  if (!/^ie_[A-Za-z0-9_-]{20,}$/.test(token)) return json(401, { error: "invalid or expired enrollment token" });
  const key = newToken("ia");
  // single statement: the token is consumed and the key set atomically, so a token can never enroll twice
  const rows = await q<{ id: string; name: string }>(
    `WITH t AS (UPDATE enroll_tokens SET used_at = now()
                 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING server_id)
     UPDATE servers s SET agent_key_hash = $2, last_seen_at = now() FROM t WHERE s.id = t.server_id RETURNING s.id, s.name`,
    [sha256(token), sha256(key)]);
  if (!rows[0]) return json(401, { error: "invalid or expired enrollment token" });
  await audit(`agent:${rows[0].name}`, "agent:enrolled", rows[0].id);
  return json(200, { server: rows[0].id, name: rows[0].name, key });
}
