// Environment variables and secrets of a project.
//
// Scopes are the files the server already understands (scripts/lib/common.sh runtime_var_files), lowest precedence
// first: common → <class> → <class>.<service> → pr-N → pr-N.<service>. Values set in a narrower scope win. A pr-N scope
// belongs to one pull request's preview only and is removed with it.
//
// Who may change what: maintainers manage preview/develop/staging; only admins touch `prod` and `common` (common
// reaches prod too). Secrets arrive already sealed by the browser to the server's public key: this module checks
// their shape and which key they were sealed to, and can never read them.
import { createHash, createPublicKey } from "node:crypto";
import { pool, q } from "./db";
import { Denied, atLeast, type Org, type Role } from "./orgs";

export const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export const SCOPE = /^(common|preview|develop|staging|prod|pr-[1-9][0-9]{0,6})(\.[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?)?$/;
export const SEALED = /^v1\.[A-Za-z0-9+/]+={0,2}\.[A-Za-z0-9+/]{16}\.[A-Za-z0-9+/]+={0,2}$/;
// Names the platform sets itself; a variable can't replace them.
const RESERVED = new Set(["PORT", "PUBLIC_URL", "INFRA_DOMAIN", "IMAGE_TAG", "GIT_BRANCH", "GIT_COMMIT"]);

/** The environment class a scope belongs to: one pull request's scope is a preview scope. */
export const scopeClass = (scope: string) => { const c = scope.split(".")[0]; return /^pr-\d+$/.test(c) ? "preview" : c; };
/** The role needed to change variables in a scope. */
export const roleForScope = (scope: string): Role => (["prod", "common"].includes(scopeClass(scope)) ? "admin" : "maintainer");

export type Project = { id: string; app: string; repo: string; prod_branch: string; staging_branch: string; develop_branch: string; previews: boolean;
  registry_host: string | null; registry_user: string | null; server_id: string; server: string;
  enc_pubkey: string | null; enc_key_id: string | null; vars_version: number; vars_applied: number; auto_create: string; preview_access: string; preview_members: string;
  preview_auth_locked: boolean; preview_public: Record<string, string> };

export async function projectIn(org: Org, projectId: string): Promise<Project> {
  if (!/^[0-9a-f-]{36}$/.test(projectId)) throw new Denied(404, "no such project");
  const [p] = await q<Project>(
    `SELECT p.id, p.app, p.repo, p.prod_branch, p.staging_branch, p.develop_branch, p.previews, p.registry_host, p.registry_user, p.server_id, s.name AS server, s.enc_pubkey, s.enc_key_id, p.vars_version, p.vars_applied, p.auto_create, p.preview_access, p.preview_members, p.preview_auth_locked, p.preview_public
       FROM projects p JOIN servers s ON s.id = p.server_id WHERE p.id = $1 AND p.org_id = $2`, [projectId, org.id]);
  if (!p) throw new Denied(404, "no such project");
  return p;
}

export async function listVars(projectId: string) {
  return q<{ scope: string; name: string; secret: boolean; value: string | null; key_id: string | null; updated_by: string | null; updated_at: Date }>(
    `SELECT v.scope, v.name, v.secret, CASE WHEN v.secret THEN NULL ELSE v.value END AS value, v.key_id,
            u.login AS updated_by, v.updated_at
       FROM project_vars v LEFT JOIN users u ON u.id = v.updated_by
      WHERE v.project_id = $1
      ORDER BY COALESCE(array_position(ARRAY['common','preview','develop','staging','prod'], split_part(v.scope, '.', 1)), 2) * 10
               + CASE WHEN v.scope LIKE 'pr-%' THEN 5 ELSE 0 END,
               length(split_part(v.scope, '.', 1)), v.scope, v.name`,
    [projectId]);
}

function check(org: Org, scope: string, name: string) {
  if (!SCOPE.test(scope)) throw new Denied(403, "scope: common, preview, develop, staging, prod or pr-<number>, optionally .<service>");
  if (!VAR_NAME.test(name)) throw new Denied(403, "name: letters, digits and _, not starting with a digit");
  if (RESERVED.has(name)) throw new Denied(403, `${name} is set by the platform`);
  const need = roleForScope(scope);
  if (!atLeast(org.role, need)) throw new Denied(403, `changing ${scopeClass(scope)} variables needs the ${need} role`);
}

/** env_file safety: the agent writes values single-quoted (taken literally); a value with a single quote is written
 *  double-quoted instead, where "$" would be expanded, so the two can't be combined. */
export function plainValueProblem(v: string) {
  if (v.length > 8192) return "value: at most 8192 characters";
  if (/[\n\r\0]/.test(v)) return "value: one line only (no line breaks)";
  if (v.includes("'") && v.includes("$")) return "value: can't contain both ' and $";
  return null;
}

/** Store one change and queue delivery to the server, in one transaction. */
async function write(projectId: string, apply: (c: import("pg").PoolClient) => Promise<void>, requestedBy: string) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await apply(c);
    const { rows: [p] } = await c.query<{ vars_version: number; server_id: string }>(
      "UPDATE projects SET vars_version = vars_version + 1 WHERE id = $1 RETURNING vars_version, server_id", [projectId]);
    // one waiting delivery is enough: it picks up the latest variables when the agent claims it
    await c.query(`INSERT INTO jobs (project_id, server_id, action, env, requested_by)
                   SELECT $1, $2, 'sync-vars', 'vars', $3
                    WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE project_id = $1 AND action = 'sync-vars' AND status = 'queued')`,
      [projectId, p.server_id, requestedBy]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

export async function setPlain(org: Org, p: Project, userId: string, login: string, scope: string, name: string, value: string) {
  check(org, scope, name);
  const bad = plainValueProblem(value);
  if (bad) throw new Denied(403, bad);
  await write(p.id, async (c) => {
    await c.query(`INSERT INTO project_vars (project_id, scope, name, secret, value, sealed, key_id, updated_by, updated_at)
                   VALUES ($1, $2, $3, false, $4, NULL, NULL, $5, now())
                   ON CONFLICT (project_id, scope, name) DO UPDATE SET secret = false, value = $4, sealed = NULL, key_id = NULL,
                     updated_by = $5, updated_at = now()`, [p.id, scope, name, value, userId]);
    await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, 'var:set', $2, $3)",
      [`user:${login}`, `${p.app} ${scope} ${name}`, org.id]);
  }, `user:${login}`);
}

export async function setSecret(org: Org, p: Project, userId: string, login: string, scope: string, name: string, sealed: string, keyId: string) {
  check(org, scope, name);
  if (!p.enc_key_id) throw new Denied(403, `server ${p.server} hasn't published its encryption key yet: update its agent`);
  if (keyId !== p.enc_key_id) throw new Denied(403, "the server's key changed while you were typing: reload the page and enter the value again");
  if (!SEALED.test(sealed) || sealed.length > 16384) throw new Denied(403, "the encrypted value is malformed");
  await write(p.id, async (c) => {
    await c.query(`INSERT INTO project_vars (project_id, scope, name, secret, value, sealed, key_id, updated_by, updated_at)
                   VALUES ($1, $2, $3, true, NULL, $4, $5, $6, now())
                   ON CONFLICT (project_id, scope, name) DO UPDATE SET secret = true, value = NULL, sealed = $4, key_id = $5,
                     updated_by = $6, updated_at = now()`, [p.id, scope, name, sealed, keyId, userId]);
    await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, 'secret:set', $2, $3)",
      [`user:${login}`, `${p.app} ${scope} ${name}`, org.id]);
  }, `user:${login}`);
}

export type ManyItem = { name: string; secret: boolean; value?: string; sealed?: string; keyId?: string };

/** Several variables for one scope, pasted at once: every one is checked first, then all are stored in one transaction
 *  and delivered once, so a mistake in one line saves none of them. */
export async function setMany(org: Org, p: Project, userId: string, login: string, scope: string, items: ManyItem[]) {
  if (!items.length) throw new Denied(403, "nothing to save");
  if (items.length > 100) throw new Denied(403, "at most 100 variables at a time");
  const names = new Set<string>();
  for (const it of items) {
    check(org, scope, it.name);
    if (names.has(it.name)) throw new Denied(403, `${it.name} is there twice`);
    names.add(it.name);
    if (it.secret) {
      if (!p.enc_key_id) throw new Denied(403, `server ${p.server} hasn't published its encryption key yet: update its agent`);
      if (it.keyId !== p.enc_key_id) throw new Denied(403, "the server's key changed while you were typing: reload the page and paste again");
      if (!it.sealed || !SEALED.test(it.sealed) || it.sealed.length > 16384) throw new Denied(403, `${it.name}: the encrypted value is malformed`);
    } else {
      const bad = plainValueProblem(it.value ?? "");
      if (bad) throw new Denied(403, `${it.name}: ${bad}`);
    }
  }
  await write(p.id, async (c) => {
    for (const it of items) {
      await c.query(`INSERT INTO project_vars (project_id, scope, name, secret, value, sealed, key_id, updated_by, updated_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
                     ON CONFLICT (project_id, scope, name) DO UPDATE SET secret = $4, value = $5, sealed = $6, key_id = $7,
                       updated_by = $8, updated_at = now()`,
        [p.id, scope, it.name, it.secret, it.secret ? null : it.value ?? "", it.secret ? it.sealed : null, it.secret ? it.keyId : null, userId]);
      await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, $2, $3, $4)",
        [`user:${login}`, it.secret ? "secret:set" : "var:set", `${p.app} ${scope} ${it.name}`, org.id]);
    }
  }, `user:${login}`);
}

export async function deleteVar(org: Org, p: Project, login: string, scope: string, name: string) {
  check(org, scope, name);
  await write(p.id, async (c) => {
    const r = await c.query("DELETE FROM project_vars WHERE project_id = $1 AND scope = $2 AND name = $3", [p.id, scope, name]);
    if (!r.rowCount) throw new Denied(404, "no such variable");
    await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, 'var:delete', $2, $3)",
      [`user:${login}`, `${p.app} ${scope} ${name}`, org.id]);
  }, `user:${login}`);
}

/** What a sync-vars job delivers: every variable of the project, secrets still sealed. */
export async function varsPayload(projectId: string) {
  const [p] = await q<{ vars_version: number; registry_host: string | null; registry_user: string | null; registry_sealed: string | null; registry_key_id: string | null }>(
    "SELECT vars_version, registry_host, registry_user, registry_sealed, registry_key_id FROM projects WHERE id = $1", [projectId]);
  const vars = await q<{ scope: string; name: string; secret: boolean; value: string | null; sealed: string | null; key_id: string | null }>(
    "SELECT scope, name, secret, value, sealed, key_id FROM project_vars WHERE project_id = $1 ORDER BY scope, name", [projectId]);
  // registry: null tells the server to forget any login it had for this project
  const registry = p?.registry_host && p.registry_sealed
    ? { host: p.registry_host, user: p.registry_user, sealed: p.registry_sealed, key_id: p.registry_key_id } : null;
  return { version: p?.vars_version ?? 0, vars, registry };
}

/** A server's RSA public key (PEM, SPKI): at least 3072 bits. Returns its id. */
export function keyIdFor(pem: string) {
  if (pem.length > 4096) throw new Error("key too large");
  const k = createPublicKey({ key: pem, format: "pem" });
  if (k.asymmetricKeyType !== "rsa") throw new Error("not an RSA key");
  const bits = k.asymmetricKeyDetails?.modulusLength ?? 0;
  if (bits < 3072) throw new Error("RSA key must be at least 3072 bits");
  const der = k.export({ type: "spki", format: "der" });
  return { id: createHash("sha256").update(der).digest("hex").slice(0, 16), pem: k.export({ type: "spki", format: "pem" }).toString() };
}

/** The environments that are up right now: last successful deploy/redeploy not followed by a destroy. */
export async function liveEnvs(projectId: string) {
  return q<{ env: string; url: string; tag: string; at: Date }>(
    `SELECT env, url, tag, finished_at AS at FROM (
       SELECT DISTINCT ON (env) env, action, url, tag, finished_at FROM jobs
        WHERE project_id = $1 AND status = 'succeeded' AND action IN ('deploy', 'redeploy', 'destroy')
        ORDER BY env, finished_at DESC) last
      WHERE action <> 'destroy'
      ORDER BY env = 'prod' DESC, env`, [projectId]);
}

/** A preview was removed: its own variables (pr-N, pr-N.<service>) go with it, and the server is told. */
export async function dropPreviewVars(projectId: string, env: string) {
  if (!/^pr-[1-9][0-9]{0,6}$/.test(env)) return 0;
  const [{ n }] = await q<{ n: number }>("SELECT count(*)::int AS n FROM project_vars WHERE project_id = $1 AND (scope = $2 OR scope LIKE $2 || '.%')", [projectId, env]);
  if (!n) return 0;
  await write(projectId, async (c) => {
    await c.query("DELETE FROM project_vars WHERE project_id = $1 AND (scope = $2 OR scope LIKE $2 || '.%')", [projectId, env]);
    await c.query("INSERT INTO audit (actor, action, detail, org_id) SELECT 'control-plane', 'var:delete', $2, org_id FROM projects WHERE id = $1",
      [projectId, `${env}: ${n} variable(s) removed with the preview`]);
  }, "control-plane");
  return n;
}

// ── private registry login ─────────────────────────────────────────────────────────────────────────────────────────
export const REGISTRY_HOST = /^[a-z0-9.-]+(:[0-9]{1,5})?$/;
export const REGISTRY_USER = /^[A-Za-z0-9._@+-]{1,128}$/;

/** Save (or with host '' remove) the login the server uses to pull this project's images. The token arrives sealed. */
export async function setRegistry(org: Org, p: Project, login: string, r: { host: string; user: string; sealed: string; keyId: string }) {
  if (!atLeast(org.role, "admin")) throw new Denied(403, "changing the registry login needs the admin role");
  if (!r.host) {
    await write(p.id, async (c) => {
      await c.query("UPDATE projects SET registry_host = NULL, registry_user = NULL, registry_sealed = NULL, registry_key_id = NULL WHERE id = $1", [p.id]);
      await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, 'registry:remove', $2, $3)", [`user:${login}`, p.app, org.id]);
    }, `user:${login}`);
    return;
  }
  const host = r.host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!REGISTRY_HOST.test(host)) throw new Denied(403, "registry: a host name such as docker.io or registry.gitlab.com");
  if (!REGISTRY_USER.test(r.user)) throw new Denied(403, "username: letters, digits and . _ @ + -");
  if (!SEALED.test(r.sealed)) throw new Denied(403, "the token wasn't encrypted correctly: reload and try again");
  if (!p.enc_key_id || r.keyId !== p.enc_key_id) throw new Denied(403, "the server's key changed: reload and try again");
  await write(p.id, async (c) => {
    await c.query("UPDATE projects SET registry_host = $2, registry_user = $3, registry_sealed = $4, registry_key_id = $5 WHERE id = $1",
      [p.id, host, r.user, r.sealed, r.keyId]);
    await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, 'registry:set', $2, $3)", [`user:${login}`, `${p.app} ${host} ${r.user}`, org.id]);
  }, `user:${login}`);
}
