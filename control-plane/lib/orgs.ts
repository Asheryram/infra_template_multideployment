// Organizations, memberships and invites. Every dashboard read and write goes through orgFor(), which answers
// "is this person a member of this organization, with at least this role?" — and 404 (not 403) for non-members,
// so the existence of other organizations is never revealed.
import { randomBytes } from "node:crypto";
import { pool, q } from "./db";
import { newToken, sha256 } from "./secrets";
import { resolveLogin, type Lookup } from "./users";

export const ROLES = ["viewer", "operator", "maintainer", "admin", "owner"] as const;
export type Role = (typeof ROLES)[number];
const rank = (r: Role) => ROLES.indexOf(r);
export const atLeast = (have: Role, need: Role) => rank(have) >= rank(need);

/** What each role may do in the dashboard. Servers run code on real machines, so they are admin business. */
export const CAN = {
  view: "viewer", redeploy: "operator", manageProjects: "maintainer", manageServers: "admin", manageMembers: "admin",
} as const satisfies Record<string, Role>;

export class Denied extends Error { constructor(public status: 403 | 404, msg: string) { super(msg); } }
export type Org = { id: string; slug: string; name: string; personal: boolean; role: Role; suspended: boolean };

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "org";

export async function myOrgs(userId: string) {
  return q<Org>(`SELECT o.id, o.slug, o.name, o.personal, m.role, o.suspended_at IS NOT NULL AS suspended
                 FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = $1 ORDER BY o.name`, [userId]);
}

/** The organization as this user sees it, if they hold at least `need`. Non-members get 404. */
export async function orgFor(userId: string, slug: string, need: Role = "viewer"): Promise<Org> {
  const [o] = await q<Org>(`SELECT o.id, o.slug, o.name, o.personal, m.role, o.suspended_at IS NOT NULL AS suspended
                            FROM organizations o JOIN memberships m ON m.org_id = o.id AND m.user_id = $1 WHERE o.slug = $2`, [userId, slug]);
  if (!o) throw new Denied(404, "no such organization");
  if (o.suspended) throw new Denied(403, "this organization is suspended; contact your platform administrator");
  if (!atLeast(o.role, need)) throw new Denied(403, `this needs the ${need} role (you are ${o.role})`);
  return o;
}

/** A new organization with `ownerId` as its owner. Only platform admins call this (lib/admin.ts). */
export async function createOrg(creatorId: string | null, ownerId: string, name: string) {
  name = name.trim();
  if (name.length < 2 || name.length > 60) throw new Denied(403, "name: 2 to 60 characters");
  const slug = `${slugify(name)}-${randomBytes(3).toString("hex")}`;
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rows: [o] } = await c.query("INSERT INTO organizations (slug, name, created_by) VALUES ($1, $2, $3) RETURNING id, slug",
      [slug, name, creatorId]);
    await c.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'owner')", [o.id, ownerId]);
    await c.query("COMMIT");
    return o as { id: string; slug: string };
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

/** The roles `actor` may hand out: admins up to maintainer, owners up to admin. Owners are made with setRole. */
export const grantable = (actor: Role): Role[] =>
  ROLES.filter((r) => r !== "owner" && (actor === "owner" || !atLeast(r, "admin")));

/** Add someone directly by GitHub username (they don't need to have signed in yet). */
export async function addMemberByLogin(actorId: string, slug: string, login: string, role: Role, lookup?: Lookup) {
  const o = await orgFor(actorId, slug, CAN.manageMembers);
  if (!ROLES.includes(role)) throw new Denied(403, "unknown role");
  if (!grantable(o.role).includes(role))
    throw new Denied(403, role === "owner" ? "add them as admin, then make them owner" : "only an owner can add admins");
  let u;
  try { u = await resolveLogin(login, lookup); } catch (e) { throw new Denied(404, (e as Error).message); }
  const [m] = await q<{ role: Role }>("SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2", [o.id, u.id]);
  if (m) throw new Denied(403, `${u.login} is already a member (${m.role})`);
  await q("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, $3)", [o.id, u.id, role]);
  return { org: o, user: u };
}

/** A single-use link joining `org` with `role`. Admins invite up to maintainer; only owners invite admins. */
export async function createInvite(userId: string, slug: string, role: Role) {
  const o = await orgFor(userId, slug, CAN.manageMembers);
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
      `UPDATE invites i SET used_at = now(), used_by = $2 FROM organizations o
        WHERE i.token_hash = $1 AND i.used_at IS NULL AND i.expires_at > now() AND o.id = i.org_id AND o.suspended_at IS NULL
       RETURNING i.org_id, i.role`, [sha256(token), userId]);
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
  return q<{ user_id: string; login: string; name: string | null; role: Role; signed_in: boolean }>(
    `SELECT u.id AS user_id, u.login, u.name, m.role, u.last_login_at IS NOT NULL AS signed_in FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = $1 ORDER BY array_position(ARRAY['owner','admin','maintainer','operator','viewer']::org_role[], m.role), u.login`, [orgId]);
}

export async function owners(orgId: string) {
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
  const [t] = await q<{ role: Role }>("SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2", [o.id, targetId]);
  if (!t) throw new Denied(404, "not a member");
  if (!self && o.role !== "owner" && atLeast(t.role, "admin")) throw new Denied(403, "only an owner can remove admins and owners");
  if (t.role === "owner" && (await owners(o.id)) <= 1) throw new Denied(403, "an organization needs at least one owner");
  await q("DELETE FROM memberships WHERE org_id = $1 AND user_id = $2", [o.id, targetId]);
}
