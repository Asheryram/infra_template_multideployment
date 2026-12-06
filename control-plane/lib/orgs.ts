// Organizations, memberships and invites. Every dashboard read and write goes through orgFor(), which answers
// "is this person a member of this organization, with at least this role?" — and 404 (not 403) for non-members,
// so the existence of other organizations is never revealed.
import { randomBytes } from "node:crypto";
import { pool, q } from "./db";
import { newToken, sha256 } from "./secrets";

export const ROLES = ["viewer", "operator", "maintainer", "admin", "owner"] as const;
export type Role = (typeof ROLES)[number];
const rank = (r: Role) => ROLES.indexOf(r);
export const atLeast = (have: Role, need: Role) => rank(have) >= rank(need);

/** What each role may do in the dashboard. Servers run code on real machines, so they are admin business. */
export const CAN = {
  view: "viewer", manageProjects: "maintainer", manageServers: "admin", manageMembers: "admin",
} as const satisfies Record<string, Role>;

export class Denied extends Error { constructor(public status: 403 | 404, msg: string) { super(msg); } }
export type Org = { id: string; slug: string; name: string; personal: boolean; role: Role };

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "org";

export async function ensurePersonalOrg(userId: string, login: string) {
  const [has] = await q("SELECT 1 FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1 AND o.personal", [userId]);
  if (has) return;
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows: [o] } = await c.query("INSERT INTO organizations (slug, name, personal) VALUES ($1, $2, true) RETURNING id",
      [`${slugify(login)}-${userId}`, login]);
    await c.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')", [o.id, userId]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

export async function myOrgs(userId: string) {
  return q<Org>(`SELECT o.id, o.slug, o.name, o.personal, m.role FROM memberships m JOIN organizations o ON o.id = m.org_id
                 WHERE m.user_id = $1 ORDER BY o.personal DESC, o.name`, [userId]);
}

/** The organization as this user sees it, if they hold at least `need`. Non-members get 404. */
export async function orgFor(userId: string, slug: string, need: Role = "viewer"): Promise<Org> {
  const [o] = await q<Org>(`SELECT o.id, o.slug, o.name, o.personal, m.role FROM organizations o
                            JOIN memberships m ON m.org_id = o.id AND m.user_id = $1 WHERE o.slug = $2`, [userId, slug]);
  if (!o) throw new Denied(404, "no such organization");
  if (!atLeast(o.role, need)) throw new Denied(403, `this needs the ${need} role (you are ${o.role})`);
  return o;
}

export async function createOrg(userId: string, name: string) {
  name = name.trim();
  if (name.length < 2 || name.length > 60) throw new Denied(403, "name: 2 to 60 characters");
  const slug = `${slugify(name)}-${randomBytes(3).toString("hex")}`;
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows: [o] } = await c.query("INSERT INTO organizations (slug, name) VALUES ($1, $2) RETURNING id, slug", [slug, name]);
    await c.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')", [o.id, userId]);
    await c.query("COMMIT");
    return o as { id: string; slug: string };
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

/** A single-use link joining `org` with `role`. Admins invite up to maintainer; only owners invite admins. */
export async function createInvite(userId: string, slug: string, role: Role) {
  const o = await orgFor(userId, slug, CAN.manageMembers);
  if (o.personal) throw new Denied(403, "a personal organization has no other members: create a team organization");
  if (role === "owner") throw new Denied(403, "invite as admin, then make them owner");
  if (!ROLES.includes(role)) throw new Denied(403, "unknown role");
  if (role === "admin" && o.role !== "owner") throw new Denied(403, "only an owner can invite admins");
  const token = newToken("inv");
  await q("INSERT INTO invites (token_hash, org_id, role, created_by, expires_at) VALUES ($1, $2, $3, $4, now() + interval '7 days')",
    [sha256(token), o.id, role, userId]);
  return token;
}

export async function acceptInvite(userId: string, token: string) {
  if (!/^inv_[A-Za-z0-9_-]{20,}$/.test(token)) throw new Denied(404, "this invite link is not valid");
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows: [inv] } = await c.query(
      `UPDATE invites SET used_at = now(), used_by = $2 WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING org_id, role`, [sha256(token), userId]);
    if (!inv) throw new Denied(404, "this invite link was already used or has expired");
    // already a member: keep the higher role
    await c.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, $3)
                   ON CONFLICT (org_id, user_id) DO UPDATE SET role = GREATEST(memberships.role, EXCLUDED.role)`,
      [inv.org_id, userId, inv.role]);
    const { rows: [o] } = await c.query("SELECT slug FROM organizations WHERE id = $1", [inv.org_id]);
    await c.query("COMMIT");
    return o.slug as string;
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

export async function members(orgId: string) {
  return q<{ user_id: string; login: string; name: string | null; role: Role }>(
    `SELECT u.id AS user_id, u.login, u.name, m.role FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = $1 ORDER BY array_position(ARRAY['owner','admin','maintainer','operator','viewer']::org_role[], m.role), u.login`, [orgId]);
}

async function owners(orgId: string) {
  return Number((await q<{ n: string }>("SELECT count(*) AS n FROM memberships WHERE org_id = $1 AND role = 'owner'", [orgId]))[0].n);
}

/** Change someone's role. Admins manage viewer..maintainer; owners manage everyone. The last owner stays owner. */
export async function setRole(actorId: string, slug: string, targetId: string, role: Role) {
  const o = await orgFor(actorId, slug, CAN.manageMembers);
  if (!ROLES.includes(role)) throw new Denied(403, "unknown role");
  const [t] = await q<{ role: Role }>("SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2", [o.id, targetId]);
  if (!t) throw new Denied(404, "not a member");
  if (o.role !== "owner" && (atLeast(t.role, "admin") || atLeast(role, "admin")))
    throw new Denied(403, "only an owner can change admins and owners");
  if (t.role === "owner" && role !== "owner" && (await owners(o.id)) <= 1) throw new Denied(403, "an organization needs at least one owner");
  await q("UPDATE memberships SET role = $3 WHERE org_id = $1 AND user_id = $2", [o.id, targetId, role]);
}

/** Remove someone (or leave, when targetId is yourself). The last owner can't leave. */
export async function removeMember(actorId: string, slug: string, targetId: string) {
  const self = String(actorId) === String(targetId);
  const o = await orgFor(actorId, slug, self ? "viewer" : CAN.manageMembers);
  if (o.personal) throw new Denied(403, "you can't leave your personal organization");
  const [t] = await q<{ role: Role }>("SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2", [o.id, targetId]);
  if (!t) throw new Denied(404, "not a member");
  if (!self && o.role !== "owner" && atLeast(t.role, "admin")) throw new Denied(403, "only an owner can remove admins and owners");
  if (t.role === "owner" && (await owners(o.id)) <= 1) throw new Denied(403, "an organization needs at least one owner");
  await q("DELETE FROM memberships WHERE org_id = $1 AND user_id = $2", [o.id, targetId]);
}
