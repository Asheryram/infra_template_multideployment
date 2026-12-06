import { pool, q } from "./db";
import { sha256, sameHash } from "./secrets";

export const STALE_MINUTES = 30;   // a job running longer than this with no report is failed (agent died mid-job)

export type Server = { id: string; name: string; owner_id: string };

/** Agent bearer key → its server, or null. Also records that the agent was seen. */
export async function agentServer(authorization: string | null, version = ""): Promise<Server | null> {
  const key = authorization?.match(/^Bearer (ia_[A-Za-z0-9_-]{20,})$/)?.[1];
  if (!key) return null;
  const h = sha256(key);
  const rows = await q<Server & { agent_key_hash: string }>(
    "UPDATE servers SET last_seen_at = now(), agent_version = COALESCE(NULLIF($2, ''), agent_version) WHERE agent_key_hash = $1 RETURNING id, name, owner_id, agent_key_hash",
    [h, version.slice(0, 40)]);
  return rows[0] && sameHash(rows[0].agent_key_hash, h) ? rows[0] : null;
}

/** Fail jobs whose agent went silent, so they don't stay "running" forever. */
export async function failStale(serverId: string) {
  await q(`UPDATE jobs SET status = 'failed', finished_at = now(),
             output = output || E'\\n[control-plane] no report from the agent for ${STALE_MINUTES} minutes; marked failed'
           WHERE server_id = $1 AND status = 'running' AND claimed_at < now() - interval '${STALE_MINUTES} minutes'`, [serverId]);
}

/** Atomically hand the oldest queued job of this server to its agent (safe with several pollers). */
export async function claimJob(serverId: string) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const r = await c.query(
      `SELECT j.id, j.action, j.env, j.tag, j.branch, j.commit_sha, j.bundle, p.app, p.repo
         FROM jobs j JOIN projects p ON p.id = j.project_id
        WHERE j.server_id = $1 AND j.status = 'queued'
        ORDER BY j.created_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED`, [serverId]);
    const job = r.rows[0];
    if (job) await c.query("UPDATE jobs SET status = 'running', claimed_at = now(), bundle = NULL WHERE id = $1", [job.id]);
    await c.query("COMMIT");
    return job ?? null;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

/** The agent reports progress or the result. Only its own running jobs can be updated. */
export async function reportJob(serverId: string, jobId: string, r: { status?: string; output?: string; url?: string; urls?: string }) {
  const final = r.status === "succeeded" || r.status === "failed";
  const rows = await q(
    `UPDATE jobs SET output = right($3, 20000), url = COALESCE($4, url), urls = COALESCE($5, urls),
            status = CASE WHEN $6 THEN $7::job_status ELSE status END,
            finished_at = CASE WHEN $6 THEN now() ELSE finished_at END
      WHERE id = $1 AND server_id = $2 AND status = 'running' RETURNING id`,
    [jobId, serverId, r.output ?? "", r.url ?? null, r.urls ?? null, final, final ? r.status : "running"]);
  return rows.length === 1;
}
