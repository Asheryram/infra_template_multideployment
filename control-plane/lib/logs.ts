// An environment's app output, on request. The agent reads the last lines of the environment's containers and blanks
// secrets before anything leaves the server; this module only queues the request and keeps the newest answer.
//
// Who may read: production's output needs an admin (it can hold customers' data); any other environment's, a maintainer,
// the same people who manage its variables.
import { pool, q } from "./db";
import { Denied, atLeast, type Org } from "./orgs";
import { liveEnvs, type Project } from "./vars";

const ENV = /^(prod|staging|develop|pr-[1-9][0-9]{0,6})$/;
const SERVICE = /^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/;
export const LOG_LINES = [100, 300, 1000] as const;

export const logsRole = (env: string) => (env === "prod" ? "admin" : "maintainer");

/** Queue a request for the environment's latest output; returns the job id. */
export async function requestLogs(org: Org, p: Project, login: string, env: string, service = "", lines = 300) {
  if (!ENV.test(env)) throw new Denied(403, "bad environment");
  if (service && !SERVICE.test(service)) throw new Denied(403, "bad service name");
  if (!(LOG_LINES as readonly number[]).includes(lines)) throw new Denied(403, "lines: 100, 300 or 1000");
  const need = logsRole(env);
  if (!atLeast(org.role, need)) throw new Denied(403, `reading ${env}'s output needs the ${need} role`);
  if (!(await liveEnvs(p.id)).some((e) => e.env === env)) throw new Denied(403, `${env} isn't running`);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    // only the newest answer is kept: app output can hold personal data
    await c.query("DELETE FROM jobs WHERE project_id = $1 AND action = 'logs' AND env = $2 AND status IN ('succeeded', 'failed')", [p.id, env]);
    const { rows: [j] } = await c.query<{ id: string }>(
      `INSERT INTO jobs (project_id, server_id, action, env, params, requested_by) VALUES ($1, $2, 'logs', $3, $4, $5) RETURNING id`,
      [p.id, p.server_id, env, JSON.stringify({ service, lines }), `user:${login}`]);
    await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, 'logs:read', $2, $3)",
      [`user:${login}`, `${p.app} ${env}${service ? ` ${service}` : ""}`, org.id]);
    await c.query("COMMIT");
    return j.id;
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

/** The newest request for an environment's output, with its answer once the server has sent it. */
export async function latestLogs(p: Project, env: string) {
  const [j] = await q<{ id: string; status: string; output: string; params: { service?: string; lines?: number } | null; requested_by: string;
    created_at: Date; finished_at: Date | null }>(
    `SELECT id, status, output, params, requested_by, created_at, finished_at FROM jobs
      WHERE project_id = $1 AND action = 'logs' AND env = $2 ORDER BY created_at DESC LIMIT 1`, [p.id, env]);
  return j ?? null;
}

/** Deploys that failed in the last few days and kept what the app printed (lib/jobs.ts: FAILURE_LOGS_DAYS). */
export async function failureLogs(projectId: string) {
  return q<{ id: string; env: string; tag: string; finished_at: Date; app_logs_until: Date }>(
    `SELECT id, env, tag, finished_at, app_logs_until FROM jobs
      WHERE project_id = $1 AND app_logs IS NOT NULL AND app_logs_until > now() ORDER BY finished_at DESC LIMIT 20`, [projectId]);
}
