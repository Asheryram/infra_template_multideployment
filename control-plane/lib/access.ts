// Who may open a project's previews:
//   members  owners and admins always; everyone else in the organization when the project says "all", or only the
//            members of the groups it names
//   guests   share links that expire, for people outside the organization (revocable)
//   agents   named access tokens that expire, sent as the X-Preview-Token header (revocable)
// Every pass the control plane signs for a person or a guest lasts at most an hour, so revoking or removing someone
// takes effect within the hour; agent tokens are revoked through the list servers refresh every minute.
import { randomUUID } from "node:crypto";
import { audit, pool, q } from "./db";
import { Denied, atLeast, type Org } from "./orgs";
import { issueAgentToken } from "./passes";
import { newToken, sha256 } from "./secrets";
import type { Project } from "./vars";

const ENV = /^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/;

/** A link's or token's previews, stored as '' (all, including future ones) or 'pr-4,pr-7'. */
export function envList(envs: string[], what: string) {
  const list = [...new Set(envs.map((e) => e.trim()).filter(Boolean))].sort();
  if (list.length > 20) throw new Denied(403, "choose at most 20 previews, or all of them");
  for (const e of list) {
    if (!ENV.test(e)) throw new Denied(403, "bad environment");
    if (!e.startsWith("pr-")) throw new Denied(403, `${what} are for previews`);
  }
  return list.join(",");
}
/** Does a stored list ('' = all) cover this environment? */
export const covers = (list: string, env: string) => !list || list.split(",").includes(env);
/** How a stored list reads in the dashboard. */
export const envLabel = (list: string) => (list ? list.split(",").join(", ") : "all previews");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const admin = (org: Org) => { if (!atLeast(org.role, "admin")) throw new Denied(403, "this needs the admin role"); };
const who = (login: string) => `user:${login}`;

// ── groups ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function listGroups(orgId: string) {
  return q<{ id: string; name: string; members: { user_id: string; login: string }[] }>(
    `SELECT g.id, g.name, coalesce(json_agg(json_build_object('user_id', u.id::text, 'login', u.login) ORDER BY u.login)
              FILTER (WHERE u.id IS NOT NULL), '[]') AS members
       FROM org_groups g
       LEFT JOIN org_group_members gm ON gm.group_id = g.id
       LEFT JOIN memberships m ON m.org_id = g.org_id AND m.user_id = gm.user_id
       LEFT JOIN users u ON u.id = m.user_id
      WHERE g.org_id = $1 GROUP BY g.id ORDER BY lower(g.name)`, [orgId]);
}

export async function createGroup(org: Org, login: string, name: string) {
  admin(org);
  name = name.trim();
  if (!name || name.length > 40) throw new Denied(403, "name: 1 to 40 characters");
  const r = await q<{ id: string }>("INSERT INTO org_groups (org_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id", [org.id, name]);
  if (!r[0]) throw new Denied(403, `there's already a group called ${name}`);
  await audit(who(login), "group:create", name, org.id);
  return r[0].id;
}

async function groupIn(org: Org, groupId: string) {
  if (!UUID.test(groupId)) throw new Denied(404, "no such group");
  const [g] = await q<{ id: string; name: string }>("SELECT id, name FROM org_groups WHERE id = $1 AND org_id = $2", [groupId, org.id]);
  if (!g) throw new Denied(404, "no such group");
  return g;
}

export async function deleteGroup(org: Org, login: string, groupId: string) {
  admin(org);
  const g = await groupIn(org, groupId);
  await q("DELETE FROM org_groups WHERE id = $1", [g.id]);
  await audit(who(login), "group:delete", g.name, org.id);
}

export async function setGroupMember(org: Org, login: string, groupId: string, userId: string, add: boolean) {
  admin(org);
  const g = await groupIn(org, groupId);
  const [m] = await q<{ login: string }>("SELECT u.login FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.user_id = $2",
    [org.id, userId]);
  if (!m) throw new Denied(404, "only members of the organization can be in its groups");
  if (add) await q("INSERT INTO org_group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [g.id, userId]);
  else await q("DELETE FROM org_group_members WHERE group_id = $1 AND user_id = $2", [g.id, userId]);
  await audit(who(login), add ? "group:add" : "group:remove", `${g.name} ${m.login}`, org.id);
}

// ── members ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function previewGroups(projectId: string) {
  return (await q<{ group_id: string }>("SELECT group_id FROM project_preview_groups WHERE project_id = $1", [projectId])).map((r) => r.group_id);
}

export async function setPreviewMembers(org: Org, p: Project, login: string, mode: string, groupIds: string[]) {
  admin(org);
  if (mode !== "all" && mode !== "groups") throw new Denied(403, "unknown setting");
  const ids = [...new Set(groupIds)];
  for (const id of ids) await groupIn(org, id);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("UPDATE projects SET preview_members = $2 WHERE id = $1", [p.id, mode]);
    await c.query("DELETE FROM project_preview_groups WHERE project_id = $1", [p.id]);
    for (const id of ids) await c.query("INSERT INTO project_preview_groups (project_id, group_id) VALUES ($1, $2)", [p.id, id]);
    await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, 'preview:members', $2, $3)",
      [who(login), `${p.app} ${mode}${mode === "groups" ? ` (${ids.length} group(s))` : ""}`, org.id]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

/** May this signed-in person open this project's previews? */
export async function memberMayOpen(userId: string, projectId: string): Promise<{ ok: boolean; why?: string }> {
  const [r] = await q<{ role: string | null; mode: string; in_group: boolean }>(
    `SELECT m.role, p.preview_members AS mode,
            EXISTS (SELECT 1 FROM project_preview_groups pg JOIN org_group_members gm ON gm.group_id = pg.group_id
                     WHERE pg.project_id = p.id AND gm.user_id = $1) AS in_group
       FROM projects p LEFT JOIN memberships m ON m.org_id = p.org_id AND m.user_id = $1 WHERE p.id = $2`, [userId, projectId]);
  if (!r?.role) return { ok: false, why: "not-member" };
  if (r.role === "owner" || r.role === "admin" || r.mode === "all" || r.in_group) return { ok: true };
  return { ok: false, why: "not-in-group" };
}

// ── guests ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const MAX_GUEST_HOURS = 30 * 24;

export async function createGuestLink(org: Org, p: Project, userId: string, login: string, label: string, envs: string[], hours: number) {
  admin(org);
  const env = envList(envs, "share links");
  label = label.trim();
  if (!label || label.length > 60) throw new Denied(403, "label: who it's for, 1 to 60 characters");
  if (!Number.isFinite(hours) || hours < 1 || hours > MAX_GUEST_HOURS) throw new Denied(403, "expiry: 1 hour to 30 days");
  const token = newToken("igl");
  await q(`INSERT INTO guest_links (project_id, label, env, token_hash, expires_at, created_by)
           VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5), $6)`, [p.id, label, env, sha256(token), Math.floor(hours), userId]);
  await audit(who(login), "guest:create", `${p.app} ${envLabel(env)} "${label}" ${Math.floor(hours)}h`, org.id);
  return `${process.env.PUBLIC_URL ?? ""}/g/${token}`;
}

export async function listGuestLinks(projectId: string) {
  return q<{ id: string; label: string; env: string; expires_at: Date; created_by: string | null; last_used_at: Date | null; active: boolean }>(
    `SELECT g.id, g.label, g.env, g.expires_at, u.login AS created_by, g.last_used_at, (g.revoked_at IS NULL AND g.expires_at > now()) AS active
       FROM guest_links g LEFT JOIN users u ON u.id = g.created_by
      WHERE g.project_id = $1 AND (g.revoked_at IS NULL AND g.expires_at > now() - interval '7 days')
      ORDER BY g.created_at DESC`, [projectId]);
}

export async function revokeGuestLink(org: Org, p: Project, login: string, id: string) {
  admin(org);
  if (!UUID.test(id)) throw new Denied(404, "no such link");
  const r = await q<{ label: string }>("UPDATE guest_links SET revoked_at = now() WHERE id = $1 AND project_id = $2 AND revoked_at IS NULL RETURNING label", [id, p.id]);
  if (!r[0]) throw new Denied(404, "no such link");
  await audit(who(login), "guest:revoke", `${p.app} "${r[0].label}"`, org.id);
}

/** The valid share link behind a token, or null. */
export async function guestLink(token: string) {
  if (!/^igl_[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const [g] = await q<{ id: string; project_id: string; label: string; env: string; expires_at: Date }>(
    `SELECT gl.id, gl.project_id, gl.label, gl.env, gl.expires_at FROM guest_links gl JOIN projects p ON p.id = gl.project_id
       JOIN organizations o ON o.id = p.org_id
      WHERE gl.token_hash = $1 AND gl.revoked_at IS NULL AND gl.expires_at > now() AND o.suspended_at IS NULL`, [sha256(token)]);
  return g ?? null;
}

// ── agents ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function createAgentToken(org: Org, p: Project, userId: string, login: string, name: string, envs: string[], days: number) {
  admin(org);
  const env = envList(envs, "tokens");
  name = name.trim();
  if (!/^[A-Za-z0-9 ._-]{1,60}$/.test(name)) throw new Denied(403, "name: letters, digits, spaces, . _ -");
  if (!Number.isFinite(days) || days < 1 || days > 90) throw new Denied(403, "expiry: 1 to 90 days");
  const jti = randomUUID(), expires = new Date(Date.now() + Math.floor(days) * 86400_000);
  const token = await issueAgentToken({ serverId: p.server_id, app: p.app, env, name, jti, expires });
  await q("INSERT INTO agent_tokens (jti, server_id, project_id, name, env, expires_at, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [jti, p.server_id, p.id, name, env, expires, userId]);
  await audit(who(login), "token:create", `${p.app} ${envLabel(env)} "${name}" ${Math.floor(days)}d`, org.id);
  return token;
}

export async function listAgentTokens(projectId: string) {
  return q<{ jti: string; name: string; env: string; expires_at: Date; created_by: string | null; active: boolean }>(
    `SELECT t.jti, t.name, t.env, t.expires_at, u.login AS created_by, (t.revoked_at IS NULL AND t.expires_at > now()) AS active
       FROM agent_tokens t LEFT JOIN users u ON u.id = t.created_by
      WHERE t.project_id = $1 AND t.revoked_at IS NULL AND t.expires_at > now() - interval '7 days' ORDER BY t.created_at DESC`, [projectId]);
}

export async function revokeAgentToken(org: Org, p: Project, login: string, jti: string) {
  admin(org);
  if (!UUID.test(jti)) throw new Denied(404, "no such token");
  const r = await q<{ name: string }>("UPDATE agent_tokens SET revoked_at = now() WHERE jti = $1 AND project_id = $2 AND revoked_at IS NULL RETURNING name", [jti, p.id]);
  if (!r[0]) throw new Denied(404, "no such token");
  await audit(who(login), "token:revoke", `${p.app} "${r[0].name}"`, org.id);
}

/** Tokens one server's gate must refuse: revoked, or of a deleted project, and not yet expired. */
export async function revokedFor(serverId: string) {
  return (await q<{ jti: string }>(
    `SELECT jti FROM agent_tokens WHERE server_id = $1 AND (revoked_at IS NOT NULL OR project_id IS NULL) AND expires_at > now()`,
    [serverId])).map((r) => r.jti);
}
