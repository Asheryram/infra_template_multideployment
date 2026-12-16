import { pool, q } from "./db";
import { sha256, sameHash } from "./secrets";
import { dropPreviewVars, varsPayload } from "./vars";

export const STALE_MINUTES = 30;   // a job running longer than this with no report is failed (agent died mid-job)

export type Server = { id: string; name: string; org_id: string };

/** Agent bearer key → its server, or null. Also records that the agent was seen. */
export async function agentServer(authorization: string | null, version = ""): Promise<Server | null> {
  const key = authorization?.match(/^Bearer (ia_[A-Za-z0-9_-]{20,})$/)?.[1];
  if (!key) return null;
  const h = sha256(key);
  const rows = await q<Server & { agent_key_hash: string }>(
    "UPDATE servers SET last_seen_at = now(), agent_version = COALESCE(NULLIF($2, ''), agent_version) WHERE agent_key_hash = $1 RETURNING id, name, org_id, agent_key_hash",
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
      `SELECT j.id, j.project_id, j.action, j.env, j.tag, j.branch, j.commit_sha, j.bundle, j.params, j.requested_by, j.pull_token, p.app, p.repo,
              json_build_object('auto_create', string_to_array(NULLIF(p.auto_create, ''), ','), 'preview_access', p.preview_access,
                                'auth_locked', p.preview_auth_locked, 'public', p.preview_public) AS settings
         FROM jobs j JOIN projects p ON p.id = j.project_id
        WHERE j.server_id = $1 AND j.status = 'queued'
        ORDER BY j.created_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED`, [serverId]);
    const job = r.rows[0];
    if (job) await c.query("UPDATE jobs SET status = 'running', claimed_at = now(), bundle = NULL, pull_token = NULL WHERE id = $1", [job.id]);
    await c.query("COMMIT");
    if (job?.action === "sync-vars") {
      // the project's variables as they are NOW (secrets still sealed to this server's key)
      job.vars = await varsPayload(job.project_id);
      await q("UPDATE jobs SET vars_version = $2 WHERE id = $1", [job.id, job.vars.version]);
    }
    return job ?? null;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

/** The agent reports progress or the result. Only its own running jobs can be updated. */
export const FAILURE_LOGS_DAYS = 3;
/** Failed deploys' app output goes after FAILURE_LOGS_DAYS. */
export async function purgeFailureLogs() {
  await q("UPDATE jobs SET app_logs = NULL, app_logs_until = NULL WHERE app_logs IS NOT NULL AND app_logs_until < now()");
}

export async function reportJob(serverId: string, jobId: string,
  r: { status?: string; output?: string; url?: string; urls?: string; result?: unknown; app_logs?: unknown }) {
  const final = r.status === "succeeded" || r.status === "failed";
  // a failed deploy's app output, kept FAILURE_LOGS_DAYS (it can hold personal data); the agent blanks secrets first
  const appLogs = r.status === "failed" && typeof r.app_logs === "string" && r.app_logs ? r.app_logs.slice(-200_000) : null;
  // only a small, structured result is kept (db info: names, states, sizes)
  const result = r.result && typeof r.result === "object" && JSON.stringify(r.result).length < 50_000 ? JSON.stringify(r.result) : null;
  const rows = await q<{ id: string; params: { upload_url?: string } | null; action: string; env: string; project_id: string }>(
    `UPDATE jobs SET output = right($3, 20000), url = COALESCE($4, url), urls = COALESCE($5, urls),
            status = CASE WHEN $6 THEN $7::job_status ELSE status END,
            finished_at = CASE WHEN $6 THEN now() ELSE finished_at END,
            result = COALESCE($8::jsonb, result),
            app_logs = CASE WHEN action IN ('deploy', 'redeploy') THEN COALESCE($9, app_logs) END,
            app_logs_until = CASE WHEN $9::text IS NOT NULL AND action IN ('deploy', 'redeploy')
                                  THEN now() + make_interval(days => $10) ELSE app_logs_until END
      WHERE id = $1 AND server_id = $2 AND status = 'running' RETURNING id, params, action, env, project_id`,
    [jobId, serverId, r.output ?? "", r.url ?? null, r.urls ?? null, final, final ? r.status : "running", result, appLogs, FAILURE_LOGS_DAYS]);
  if (appLogs) await purgeFailureLogs();
  const uploadUrl = rows[0]?.params?.upload_url;
  if (final && uploadUrl) {
    // the server has the (encrypted) upload now, or failed with it: either way it's not kept
    try { const { del } = await import("@vercel/blob"); await del(uploadUrl); } catch { /* expires on its own after a day */ }
  }
  if (rows.length === 1 && r.status === "succeeded") {
    // the server now has this version of the project's variables on disk
    await q(`UPDATE projects p SET vars_applied = GREATEST(p.vars_applied, j.vars_version)
               FROM jobs j WHERE j.id = $1 AND j.action = 'sync-vars' AND j.vars_version IS NOT NULL AND p.id = j.project_id`, [jobId]);
  }
  if (rows.length === 1 && r.status === "succeeded" && rows[0].action === "destroy") {
    // a closed pull request's own variables go with its preview
    try { await dropPreviewVars(rows[0].project_id, rows[0].env); } catch (e) { console.error("dropping preview variables", e); }
  }
  return rows.length === 1;
}
