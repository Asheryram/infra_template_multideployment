// Cleaning SQL kept in the app's repository (infra.yml: databases[].scrub_file and check_file), so changes to it are
// reviewed in pull requests instead of drifting in the dashboard.
//
// That SQL is what keeps real people's data out of previews, so a pull request must never be able to weaken it (a pull
// request deploys its own files before anyone reviews them). Two rules:
//   1. It is read only from the branch that feeds production (or, when nothing does, staging, then develop): code that
//      was merged. The workflow sends it from there; anything else is refused by the signed git ref.
//   2. A new version waits until an admin approves it. Preview data is always built with the approved version, so even a
//      bad merge changes nothing until someone with the admin role has read it.
import { createHash } from "node:crypto";
import { pool, q } from "./db";
import { Denied, atLeast, type Org } from "./orgs";
import type { Project as Tracking } from "./rules";

export const SQL_MAX = 100_000;
const DBID = /^[a-z0-9-]+:[A-Za-z_][A-Za-z0-9_]*$/;   // as in databases.ts (no import: it imports this file)
export const FILE = /^\.infradeploy\/[A-Za-z0-9._/-]{1,200}\.sql$/;

/** The branch whose files Shiplet trusts for cleaning SQL: the most protected one the project tracks. */
export const sqlBranch = (p: Pick<Tracking, "prod_branch" | "staging_branch" | "develop_branch">) =>
  p.prod_branch || p.staging_branch || p.develop_branch || "";

export type RepoSqlFile = { db: string; scrub_file?: string; check_file?: string; scrub?: string; check?: string };
export type RepoSqlRow = {
  db_id: string; scrub_file: string; check_file: string;
  pending_scrub: string | null; pending_check: string | null; pending_hash: string | null; pending_commit: string | null; pending_at: Date | null;
  approved_scrub: string; approved_check: string; approved_hash: string | null; approved_commit: string | null;
  approved_by: string | null; approved_at: Date | null;
};

export const sqlHash = (scrub: string, check: string) => createHash("sha256").update(`${scrub}\0${check}`).digest("hex");

/** Validates what a workflow sent: → the files, or a reason. */
export function parseFiles(body: unknown): RepoSqlFile[] | string {
  const files = (body as { files?: unknown })?.files;
  if (!Array.isArray(files) || files.length > 20) return "files must be a list of at most 20 databases";
  const seen = new Set<string>();
  for (const f of files as RepoSqlFile[]) {
    if (!f || typeof f !== "object" || !DBID.test(String(f.db ?? ""))) return "each file needs db: <service>:<VARIABLE>";
    if (seen.has(f.db)) return `${f.db} is listed twice`;
    seen.add(f.db);
    for (const k of ["scrub_file", "check_file"] as const) if (f[k] !== undefined && (typeof f[k] !== "string" || (f[k] && !FILE.test(f[k]!)) || f[k]!.includes(".."))) return `${f.db}: bad ${k}`;
    for (const k of ["scrub", "check"] as const) if (f[k] !== undefined && (typeof f[k] !== "string" || f[k]!.length > SQL_MAX)) return `${f.db}: ${k} must be text of at most ${SQL_MAX} characters`;
  }
  return files as RepoSqlFile[];
}

/** Store what the production branch's files say. An unchanged version is a no-op; a changed one waits for approval;
 *  a database no longer listed waits as "removed" (empty), also until approved. → the databases now waiting. */
export async function receiveRepoSql(projectId: string, orgId: string, commit: string, files: RepoSqlFile[]) {
  const c = await pool.connect();
  const waiting: string[] = [];
  try {
    await c.query("BEGIN");
    const { rows: have } = await c.query<RepoSqlRow>("SELECT * FROM repo_sql WHERE project_id = $1 FOR UPDATE", [projectId]);
    const want = new Map(files.map((f) => [f.db, f]));
    for (const h of have) if (!want.has(h.db_id)) want.set(h.db_id, { db: h.db_id, scrub: "", check: "" });
    for (const f of want.values()) {
      const scrub = (f.scrub ?? "").trim(), check = (f.check ?? "").trim(), hash = sqlHash(scrub, check);
      const row = have.find((h) => h.db_id === f.db);
      if (!row && !scrub && !check) continue;
      if (row?.approved_hash === hash || (!row?.approved_hash && !scrub && !check)) {
        // what's approved already (or nothing to approve): drop anything waiting
        await c.query(`UPDATE repo_sql SET pending_scrub = NULL, pending_check = NULL, pending_hash = NULL, pending_commit = NULL,
                         pending_at = NULL, scrub_file = $3, check_file = $4 WHERE project_id = $1 AND db_id = $2`,
          [projectId, f.db, f.scrub_file ?? row?.scrub_file ?? "", f.check_file ?? row?.check_file ?? ""]);
        continue;
      }
      if (row?.pending_hash === hash) { waiting.push(f.db); continue; }
      await c.query(`INSERT INTO repo_sql (project_id, db_id, scrub_file, check_file, pending_scrub, pending_check, pending_hash, pending_commit, pending_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
                     ON CONFLICT (project_id, db_id) DO UPDATE SET scrub_file = $3, check_file = $4, pending_scrub = $5, pending_check = $6,
                       pending_hash = $7, pending_commit = $8, pending_at = now()`,
        [projectId, f.db, f.scrub_file ?? "", f.check_file ?? "", scrub, check, hash, commit.slice(0, 64)]);
      await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ('workflow', 'db:repo-sql-received', $1, $2)",
        [`${f.db} ${scrub || check ? "new version" : "removed from the repo"} at ${commit.slice(0, 12)}: waiting for an admin`, orgId]);
      waiting.push(f.db);
    }
    await c.query("COMMIT");
    return waiting;
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

export async function repoSql(projectId: string) {
  return q<RepoSqlRow>(`SELECT r.*, u.login AS approved_by FROM repo_sql r LEFT JOIN users u ON u.id = r.approved_by
                          WHERE r.project_id = $1 ORDER BY r.db_id`, [projectId]);
}

/** The repo's row that governs a preview data entry: the same database, or the only one when the dashboard saved it for
 *  "the app's only database" (''). Only rows the repo currently provides count (approved and not empty). */
export function governing(rows: RepoSqlRow[], dbId: string) {
  const live = rows.filter((r) => r.approved_hash && (r.approved_scrub || r.approved_check));
  return live.find((r) => r.db_id === dbId) ?? (dbId === "" && live.length === 1 ? live[0] : null);
}
/** Same, including rows that only wait for approval (for showing them). */
export function related(rows: RepoSqlRow[], dbId: string) {
  return rows.find((r) => r.db_id === dbId) ?? (dbId === "" && rows.length === 1 ? rows[0] : null);
}

/** An admin approves what's waiting. `hash` is what they read, so a version that arrived meanwhile isn't approved blind. */
export async function approveRepoSql(org: Org, projectId: string, userId: string, login: string, db: string, hash: string) {
  if (!atLeast(org.role, "admin")) throw new Denied(403, "approving cleaning SQL needs the admin role");
  if (!DBID.test(db)) throw new Denied(403, "bad database id");
  const rows = await q<{ db_id: string }>(
    `UPDATE repo_sql SET approved_scrub = pending_scrub, approved_check = pending_check, approved_hash = pending_hash,
            approved_commit = pending_commit, approved_by = $4, approved_at = now(),
            pending_scrub = NULL, pending_check = NULL, pending_hash = NULL, pending_commit = NULL, pending_at = NULL
      WHERE project_id = $1 AND db_id = $2 AND pending_hash = $3 RETURNING db_id`, [projectId, db, hash, userId]);
  if (rows.length !== 1) throw new Denied(403, "a newer version arrived or it was already approved: reload and read it again");
  await q("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, 'db:repo-sql-approved', $2, $3)",
    [`user:${login}`, `${db} ${hash.slice(0, 12)}`, org.id]);
}
