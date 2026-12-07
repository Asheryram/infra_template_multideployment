// Platform admins: the operators of this control plane. They create organizations, appoint and remove anyone, rename
// and suspend organizations. Who they are comes ONLY from the PLATFORM_ADMIN_GITHUB_IDS environment variable (GitHub
// numeric ids, comma-separated), never from the database, so no bug or SQL write in the app can make someone an admin.
// Every action is recorded in the affected organization's audit log as "admin:<login>", visible to its members.
import { audit, pool, q } from "./db";
import { Denied, ROLES, createOrg, type Role } from "./orgs";
import { resolveLogin, type Lookup } from "./users";

export type Admin = { id: string; login: string; github_id: string };

export function adminIds(env = process.env.PLATFORM_ADMIN_GITHUB_IDS ?? "") {
  return new Set(env.split(",").map((s) => s.trim()).filter((s) => /^\d{1,12}$/.test(s)));
}
export const isPlatformAdmin = (u: { github_id: string | number } | null) => !!u && adminIds().has(String(u.github_id));

/** The admin, or a 404: the admin area doesn't exist for anyone else. */
export function requireAdmin<T extends { github_id: string | number } | null>(u: T): NonNullable<T> {
  if (!u || !isPlatformAdmin(u)) throw new Denied(404, "not found");
  return u as NonNullable<T>;
}

const who = (a: Admin) => `admin:${a.login}`;
const isRole = (r: string): r is Role => (ROLES as readonly string[]).includes(r);

async function orgById(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Denied(404, "no such organization");
  const [o] = await q<{ id: string; slug: string; name: string; suspended_at: Date | null; created_at: Date }>(
    "SELECT id, slug, name, suspended_at, created_at FROM organizations WHERE id = $1", [id]);
  if (!o) throw new Denied(404, "no such organization");
  return o;
}
export const getOrg = orgById;

export async function listOrgs() {
  return q<{ id: string; slug: string; name: string; suspended: boolean; members: number; owners: string; servers: number; projects: number; created_at: Date }>(
    `SELECT o.id, o.slug, o.name, o.suspended_at IS NOT NULL AS suspended, o.created_at,
            (SELECT count(*)::int FROM memberships m WHERE m.org_id = o.id) AS members,
            (SELECT coalesce(string_agg(u.login, ', ' ORDER BY u.login), '') FROM memberships m JOIN users u ON u.id = m.user_id
              WHERE m.org_id = o.id AND m.role = 'owner') AS owners,
            (SELECT count(*)::int FROM servers s WHERE s.org_id = o.id) AS servers,
            (SELECT count(*)::int FROM projects p WHERE p.org_id = o.id) AS projects
       FROM organizations o ORDER BY o.suspended_at IS NOT NULL, lower(o.name)`);
}

export async function listPeople() {
  return q<{ id: string; login: string; name: string | null; last_login_at: Date | null; orgs: string }>(
    `SELECT u.id, u.login, u.name, u.last_login_at,
            coalesce(string_agg(o.name || ' (' || m.role || ')', ', ' ORDER BY o.name), '') AS orgs
       FROM users u LEFT JOIN memberships m ON m.user_id = u.id LEFT JOIN organizations o ON o.id = m.org_id
      GROUP BY u.id ORDER BY u.last_login_at DESC NULLS LAST, lower(u.login)`);
}

export async function orgAudit(orgId: string, limit = 50) {
  return q<{ at: Date; actor: string; action: string; detail: string }>(
    "SELECT at, actor, action, detail FROM audit WHERE org_id = $1 ORDER BY at DESC LIMIT $2", [orgId, limit]);
}

/** A new organization, owned by the person with GitHub username `ownerLogin` (who may not have signed in yet). */
export async function adminCreateOrg(a: Admin, name: string, ownerLogin: string, lookup?: Lookup) {
  let owner;
  try { owner = await resolveLogin(ownerLogin, lookup); } catch (e) { throw new Denied(404, (e as Error).message); }
  const o = await createOrg(a.id, owner.id, name);
  await audit(who(a), "org:create", `${name.trim()} owner=${owner.login}`, o.id);
  return o;
}

export async function adminAddMember(a: Admin, orgId: string, login: string, role: string, lookup?: Lookup) {
  const o = await orgById(orgId);
  if (!isRole(role)) throw new Denied(403, "unknown role");
  let u;
  try { u = await resolveLogin(login, lookup); } catch (e) { throw new Denied(404, (e as Error).message); }
  const [m] = await q<{ role: Role }>("SELECT role FROM memberships WHERE org_id = $1 AND user_id = $2", [o.id, u.id]);
  if (m) throw new Denied(403, `${u.login} is already a member (${m.role}); change their role instead`);
  await q("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, $3)", [o.id, u.id, role]);
  await audit(who(a), "member:add", `${u.login} as ${role}`, o.id);
  return u;
}

/** Change a role or remove someone, in one transaction that locks the organization's memberships, so two admins acting
 *  at once can never leave an organization without an owner. */
async function changeMembership(a: Admin, orgId: string, userId: string, role: Role | null) {
  const o = await orgById(orgId);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT 1 FROM memberships WHERE org_id = $1 FOR UPDATE", [o.id]);
    const { rows: [t] } = await c.query<{ role: Role; login: string }>(
      "SELECT m.role, u.login FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = $1 AND m.user_id = $2", [o.id, userId]);
    if (!t) throw new Denied(404, "not a member");
    if (t.role === "owner" && role !== "owner") {
      const { rows: [n] } = await c.query<{ n: number }>("SELECT count(*)::int AS n FROM memberships WHERE org_id = $1 AND role = 'owner'", [o.id]);
      if (n.n <= 1) throw new Denied(403, "an organization needs at least one owner: make someone else owner first");
    }
    if (role) await c.query("UPDATE memberships SET role = $3 WHERE org_id = $1 AND user_id = $2", [o.id, userId, role]);
    else await c.query("DELETE FROM memberships WHERE org_id = $1 AND user_id = $2", [o.id, userId]);
    await c.query("INSERT INTO audit (actor, action, detail, org_id) VALUES ($1, $2, $3, $4)",
      [who(a), role ? "member:role" : "member:remove", role ? `${t.login} ${t.role} → ${role}` : t.login, o.id]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

export async function adminSetRole(a: Admin, orgId: string, userId: string, role: string) {
  if (!isRole(role)) throw new Denied(403, "unknown role");
  await changeMembership(a, orgId, userId, role);
}
export const adminRemoveMember = (a: Admin, orgId: string, userId: string) => changeMembership(a, orgId, userId, null);

export async function adminRenameOrg(a: Admin, orgId: string, name: string) {
  const o = await orgById(orgId);
  name = name.trim();
  if (name.length < 2 || name.length > 60) throw new Denied(403, "name: 2 to 60 characters");
  await q("UPDATE organizations SET name = $2 WHERE id = $1", [o.id, name]);   // the slug (URL) stays: links keep working
  await audit(who(a), "org:rename", `${o.name} → ${name}`, o.id);
}

/** Suspended: members can't open it, invites stop working, its repos can't deploy. Nothing is deleted. */
export async function adminSuspend(a: Admin, orgId: string, suspended: boolean) {
  const o = await orgById(orgId);
  await q(`UPDATE organizations SET suspended_at = ${suspended ? "now()" : "NULL"} WHERE id = $1`, [o.id]);
  await audit(who(a), suspended ? "org:suspend" : "org:unsuspend", o.name, o.id);
}

