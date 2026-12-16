// Databases from the dashboard. The work happens on the server (`infra db …`, run by the agent as a `db` job); this
// module decides who may ask for what and remembers where preview data comes from.
//
// Who may do what:
//   look (info)                         viewer
//   create / wipe / copy into non-prod  maintainer (wipe and copy are never allowed INTO prod from here)
//   create in prod                      admin
//   copy FROM prod, or INTO a preview   never (real data goes through preview data, cleaned; previews use reset)
//   reset a preview to preview data    maintainer
//   preview data source and building it maintainer; from prod: admin, with clean-up SQL
import { pool, q } from "./db";
import { Denied, atLeast, type Org } from "./orgs";
import { SEALED, liveEnvs, type Project } from "./vars";
import { governing, repoSql } from "./repo-sql";

export const ENV = /^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/;
export const DBID = /^[a-z0-9-]+:[A-Za-z_][A-Za-z0-9_]*$/;
export const AUTO = ["preview", "develop", "staging"] as const;
export const envClass = (env: string) => (env.startsWith("pr-") ? "preview" : env);

type Op = "info" | "create" | "wipe" | "seed" | "reset";

// Real data only ever reaches another environment through the preview data path, which demands clean-up SQL and a
// check (saveDataSource). So the one-click copy never reads production, and never writes into a preview: a preview runs
// pull-request code and can be opened with guest links and tokens. A preview is refilled with `reset` instead: its
// databases are rebuilt from the (cleaned) preview data.
export function roleFor(op: Op, env: string, from = ""): "viewer" | "maintainer" | "admin" | null {
  if (op === "info") return "viewer";
  if (op === "reset") return env.startsWith("pr-") ? "maintainer" : null;
  if (op === "wipe" || op === "seed") {
    if (env === "prod") return null;                       // never from the dashboard
    if (op === "seed" && (from === "prod" || env.startsWith("pr-"))) return null;
    return "maintainer";
  }
  return env === "prod" ? "admin" : "maintainer";
}

/** Why roleFor refused, in words. */
function refusal(op: Op, env: string, from: string) {
  if (op === "wipe") return "production data can't be wiped from the dashboard";
  if (op === "reset") return "only a preview can be reset to the preview data";
  if (env === "prod") return "nothing is copied into production from the dashboard";
  if (from === "prod") return "production data is only copied through Preview data, with clean-up SQL: it holds real people's data";
  return "a preview gets its data from the preview data: use Reset";
}

async function queue(org: Org, p: Project, login: string, params: Record<string, unknown>, detail: string) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows: [j] } = await c.query<{ id: string }>(
      `INSERT INTO jobs (project_id, server_id, action, env, params, requested_by) VALUES ($1, $2, 'db', $3, $4, $5) RETURNING id`,
      [p.id, p.server_id, String(params.env ?? params.op), JSON.stringify(params), `user:${login}`]);
    await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, $2, $3, $4)",
      [`user:${login}`, `db:${params.op}`, `${p.app} ${detail} job=${j.id}`, org.id]);
    await c.query("COMMIT");
    return j.id;
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

/** One operation on one environment's database(s). Returns the job id. */
export async function dbAction(org: Org, p: Project, login: string, op: Op, env: string, opts: { db?: string; from?: string } = {}) {
  const db = opts.db ?? "", from = opts.from ?? "";
  if (!["info", "create", "wipe", "seed", "reset"].includes(op)) throw new Denied(403, "unknown operation");
  if (!ENV.test(env)) throw new Denied(403, "bad environment");
  if (db && !DBID.test(db)) throw new Denied(403, "bad database id");
  const need = roleFor(op, env, from);
  if (!need) throw new Denied(403, refusal(op, env, from));
  if (!atLeast(org.role, need)) throw new Denied(403, `this needs the ${need} role`);
  const live = (await liveEnvs(p.id)).map((e) => e.env);
  if (!live.includes(env)) throw new Denied(403, `${env} isn't running`);
  if (op === "seed") {
    if (!ENV.test(from) || from === env) throw new Denied(403, "choose another environment to copy from");
    if (!live.includes(from)) throw new Denied(403, `${from} isn't running`);
  }
  return queue(org, p, login, { op, env, ...(db ? { db } : {}), ...(op === "seed" ? { from } : {}) },
    `${op} ${env}${db ? ` ${db}` : ""}${from ? ` from ${from}` : ""}`);
}

/** The newest database listing the server sent for an environment. */
/** Each environment's latest known database state. Agents from 0.4.7 send it with every deploy, redeploy and database
 *  job (and a Check), so it's current without anyone asking. */
export async function lastInfo(projectId: string) {
  return q<{ env: string; result: { databases: { id: string; service: string; inject_as: string; name: string; created: boolean;
    exists: boolean; wiped: boolean; size: string; origin?: string; origin_at?: string }[] }; at: Date }>(
    `SELECT DISTINCT ON (env) COALESCE(NULLIF(params->>'env', ''), env) AS env, result, finished_at AS at FROM jobs
      WHERE project_id = $1 AND finished_at IS NOT NULL AND jsonb_typeof(result->'databases') = 'array'
        AND (action IN ('deploy', 'redeploy') OR (action = 'db' AND params->>'op' IN ('info', 'create', 'wipe', 'seed', 'reset')))
      ORDER BY COALESCE(NULLIF(params->>'env', ''), env), finished_at DESC`, [projectId]);
}

// ── preview data ─────────────────────────────────────────────────────────────────────────────────────────────────
export type PreviewSource = "empty" | "env" | "url" | "link" | "upload";
export type PreviewInput = {
  db: string; source: PreviewSource; from?: string; sealed?: string; keyId?: string; uploadUrl?: string; uploadId?: string;
  scrub?: string; check?: string; noScrub?: boolean;
};

const UPLOAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Our Blob store's files for this project only: https://<store>.public.blob.vercel-storage.com/uploads/<project>/<id>-<suffix>.enc */
export function uploadUrlOk(url: string, projectId: string, uploadId: string) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /^[a-z0-9]+\.public\.blob\.vercel-storage\.com$/.test(u.hostname)
      && u.pathname.startsWith(`/uploads/${projectId}/${uploadId}`) && UPLOAD_ID.test(uploadId) && !u.search && !u.hash;
  } catch { return false; }
}

export async function previewData(projectId: string) {
  return q<{ db_id: string; source: PreviewSource; from_env: string | null; scrub_sql: string; check_sql: string; no_scrub: boolean;
    key_id: string | null; last_job: string | null; status: string | null; finished_at: Date | null; updated_by: string | null; updated_at: Date }>(
    `SELECT d.db_id, d.source, d.from_env, d.scrub_sql, d.check_sql, d.no_scrub, d.key_id, d.last_job, j.status, j.finished_at,
            u.login AS updated_by, d.updated_at
       FROM preview_data d LEFT JOIN jobs j ON j.id = d.last_job LEFT JOIN users u ON u.id = d.updated_by
      WHERE d.project_id = $1 ORDER BY d.db_id`, [projectId]);
}

function templateParams(projectId: string, row: { db_id: string; source: string; from_env: string | null; sealed: string | null;
  key_id: string | null; upload_url: string | null; upload_id: string | null; scrub_sql: string; check_sql: string; no_scrub: boolean }) {
  if (row.source === "empty") return { op: "drop-template", ...(row.db_id ? { db: row.db_id } : {}) };
  return {
    op: "template", source: row.source, ...(row.db_id ? { db: row.db_id } : {}),
    ...(row.source === "env" ? { from: row.from_env } : {}),
    ...(row.sealed ? { sealed: row.sealed } : {}), ...(row.key_id ? { key_id: row.key_id } : {}),
    ...(row.source === "upload" ? { upload_url: row.upload_url, upload_id: row.upload_id } : {}),
    ...(row.scrub_sql ? { scrub: row.scrub_sql } : {}), ...(row.check_sql ? { check: row.check_sql } : {}),
    ...(row.no_scrub ? { no_scrub: true } : {}),
  };
}

/** Save where preview data comes from and build it now. Sealed values are opaque here; the agent opens them. */
export async function setPreviewData(org: Org, p: Project, userId: string, login: string, d: PreviewInput) {
  if (!atLeast(org.role, "maintainer")) throw new Denied(403, "changing preview data needs the maintainer role");
  if (d.db && !DBID.test(d.db)) throw new Denied(403, "bad database id");
  if (!["empty", "env", "url", "link", "upload"].includes(d.source)) throw new Denied(403, "unknown source");
  const formScrub = (d.scrub ?? "").trim(), formCheck = (d.check ?? "").trim();
  if (formScrub.length > 100000 || formCheck.length > 100000) throw new Denied(403, "SQL: at most 100 000 characters");
  // cleaning SQL from the repo (approved by an admin) wins over what the form says
  const repo = governing(await repoSql(p.id), d.db);
  const scrub = repo ? repo.approved_scrub : formScrub, check = repo ? repo.approved_check : formCheck;
  if (d.source === "env") {
    if (!ENV.test(d.from ?? "")) throw new Denied(403, "choose an environment");
    if (d.from === "prod" && !atLeast(org.role, "admin")) throw new Denied(403, "copying production data needs the admin role");
    if (d.from === "prod" && !scrub) throw new Denied(403, "data from production must be cleaned: add clean-up SQL");
    if (d.from!.startsWith("pr-")) throw new Denied(403, "previews can't be the source of preview data");
  }
  if ((d.source === "env" || d.source === "url") && !scrub && !d.noScrub)
    throw new Denied(403, "this source may hold real data: add clean-up SQL, or tick \"holds no real data\"");
  if (d.source === "url" || d.source === "link") {
    if (!SEALED.test(d.sealed ?? "")) throw new Denied(403, "the encrypted value is malformed");
    if (!p.enc_key_id || d.keyId !== p.enc_key_id) throw new Denied(403, "the server's key changed: reload and enter it again");
  }
  if (d.source === "upload") {
    if (!uploadUrlOk(d.uploadUrl ?? "", p.id, d.uploadId ?? "")) throw new Denied(403, "that upload doesn't belong to this project");
    if (!p.enc_key_id || d.keyId !== p.enc_key_id) throw new Denied(403, "the server's key changed: reload and upload again");
  }
  const row = {
    db_id: d.db, source: d.source, from_env: d.source === "env" ? d.from! : null,
    sealed: d.source === "url" || d.source === "link" ? d.sealed! : null,
    key_id: ["url", "link", "upload"].includes(d.source) ? d.keyId! : null,
    upload_url: d.source === "upload" ? d.uploadUrl! : null, upload_id: d.source === "upload" ? d.uploadId! : null,
    scrub_sql: formScrub, check_sql: formCheck, no_scrub: !!d.noScrub && !scrub,
  };
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const params = templateParams(p.id, { ...row, scrub_sql: scrub, check_sql: check });
    const { rows: [j] } = await c.query<{ id: string }>(
      `INSERT INTO jobs (project_id, server_id, action, env, params, requested_by) VALUES ($1, $2, 'db', 'template', $3, $4) RETURNING id`,
      [p.id, p.server_id, JSON.stringify(params), `user:${login}`]);
    await c.query(`INSERT INTO preview_data (project_id, db_id, source, from_env, sealed, key_id, upload_url, upload_id, scrub_sql, check_sql,
                                             no_scrub, last_job, updated_by, updated_at)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now())
                   ON CONFLICT (project_id, db_id) DO UPDATE SET source = $3, from_env = $4, sealed = $5, key_id = $6, upload_url = $7,
                     upload_id = $8, scrub_sql = $9, check_sql = $10, no_scrub = $11, last_job = $12, updated_by = $13, updated_at = now()`,
      [p.id, row.db_id, row.source, row.from_env, row.sealed, row.key_id, row.upload_url, row.upload_id, row.scrub_sql, row.check_sql,
       row.no_scrub, j.id, userId]);
    await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, 'db:preview-data', $2, $3)",
      [`user:${login}`, `${p.app}${d.db ? ` ${d.db}` : ""} source=${d.source}${row.from_env ? ` from=${row.from_env}` : ""}${scrub ? " scrubbed" : ""}${check ? " checked" : ""}${repo ? ` (SQL from the repo, ${repo.approved_hash!.slice(0, 12)})` : ""} job=${j.id}`, org.id]);
    await c.query("COMMIT");
    return j.id;
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

/** Build the preview data again from the saved source (fresh copy of an environment, link or database). */
export async function rebuildPreviewData(org: Org, p: Project, login: string, db: string) {
  if (!atLeast(org.role, "maintainer")) throw new Denied(403, "this needs the maintainer role");
  const [row] = await q<Parameters<typeof templateParams>[1]>("SELECT * FROM preview_data WHERE project_id = $1 AND db_id = $2", [p.id, db]);
  if (!row) throw new Denied(404, "no preview data source saved yet");
  if (row.source === "upload") throw new Denied(403, "an upload is used once: upload the file again");
  if (row.key_id && row.key_id !== p.enc_key_id) throw new Denied(403, "the server's key changed: enter the link again");
  if (row.source === "env" && row.from_env === "prod" && !atLeast(org.role, "admin")) throw new Denied(403, "copying production data needs the admin role");
  const repo = governing(await repoSql(p.id), db);
  const sql = repo ? { scrub_sql: repo.approved_scrub, check_sql: repo.approved_check } : {};
  if (row.source === "env" && row.from_env === "prod" && !(repo ? repo.approved_scrub : row.scrub_sql))
    throw new Denied(403, "data from production must be cleaned: add clean-up SQL");
  const id = await queue(org, p, login, { ...templateParams(p.id, { ...row, ...sql }), env: "template" }, `rebuild preview data${db ? ` ${db}` : ""}`);
  await q("UPDATE preview_data SET last_job = $3 WHERE project_id = $1 AND db_id = $2", [p.id, db, id]);
  return id;
}

/** Which environment classes get their databases created on deploy (previews by default; never prod), and who may open
 *  previews. Both live on the server as small per-app files the CLI reads at deploy time. */
export async function setAutoCreate(org: Org, p: Project & { preview_access?: string }, login: string, classes: string[]) {
  if (!atLeast(org.role, "maintainer")) throw new Denied(403, "this needs the maintainer role");
  const list = AUTO.filter((c) => classes.includes(c));
  await q("UPDATE projects SET auto_create = $2 WHERE id = $1", [p.id, list.join(",")]);
  return pushSettings(org, p, login, `auto-create ${list.join(",") || "none"}`);
}

export async function setPreviewAccess(org: Org, p: Project, login: string, access: string) {
  if (!atLeast(org.role, "admin")) throw new Denied(403, "changing who can open previews needs the admin role");
  if (access !== "members") throw new Denied(403, "unknown setting: previews are always gated by the organization");
  await q("UPDATE projects SET preview_access = $2 WHERE id = $1", [p.id, access]);
  return pushSettings(org, p, login, `preview access ${access}`);
}

async function pushSettings(org: Org, p: Project, login: string, detail: string) {
  const [s] = await q<{ auto_create: string; preview_access: string; preview_auth_locked: boolean; preview_public: Record<string, string> }>(
    "SELECT auto_create, preview_access, preview_auth_locked, preview_public FROM projects WHERE id = $1", [p.id]);
  return queue(org, p, login, { op: "settings", env: "settings", auto_create: s.auto_create.split(",").filter(Boolean),
    preview_access: s.preview_access, auth_locked: s.preview_auth_locked, public: s.preview_public }, detail);
}

/** Previews always need sign-in, whatever infra.yml says (admins). Takes effect at each preview's next deploy. */
export async function setPreviewAuthLocked(org: Org, p: Project, login: string, locked: boolean) {
  if (!atLeast(org.role, "admin")) throw new Denied(403, "this needs the admin role");
  await q("UPDATE projects SET preview_auth_locked = $2 WHERE id = $1", [p.id, locked]);
  return pushSettings(org, p, login, locked ? "previews always need sign-in" : "preview sign-in follows infra.yml");
}

export const PUBLIC_HOURS = [1, 24, 72, 168] as const;   // at most a week: a public preview always closes by itself

/** Open one preview to anyone until a time, or close it again (hours = 0). Admins; previews only, never production. */
export async function setPreviewPublic(org: Org, p: Project, login: string, env: string, hours: number) {
  if (!atLeast(org.role, "admin")) throw new Denied(403, "opening a preview to everyone needs the admin role");
  if (!/^pr-[1-9][0-9]{0,6}$/.test(env)) throw new Denied(403, "only a pull request's preview can be opened to everyone");
  if (hours !== 0 && !(PUBLIC_HOURS as readonly number[]).includes(hours)) throw new Denied(403, "1 hour, 1 day, 3 days or 7 days");
  const until = hours ? new Date(Date.now() + hours * 3600_000).toISOString() : null;
  await q(`UPDATE projects SET preview_public = CASE WHEN $3::text IS NULL THEN preview_public - $2 ELSE preview_public || jsonb_build_object($2::text, $3::text) END
            WHERE id = $1`, [p.id, env, until]);
  // drop entries that have run out, so the list only shows what's open
  await q(`UPDATE projects SET preview_public = COALESCE((SELECT jsonb_object_agg(k, v) FROM jsonb_each_text(preview_public) AS e(k, v)
            WHERE v::timestamptz > now()), '{}'::jsonb) WHERE id = $1`, [p.id]);
  await q("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, $2, $3, $4)",
    [`user:${login}`, until ? "preview:public" : "preview:private", `${p.app} ${env}${until ? ` until ${until}` : ""}`, org.id]);
  return pushSettings(org, p, login, until ? `${env} open to everyone until ${until}` : `${env} needs sign-in again`);
}
