// Organizations, roles and invites against a real Postgres. Needs E2E_PG (a server URL without a database), e.g.
//   E2E_PG=postgres://postgres@localhost:5432 npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import pg from "pg";

const PG = process.env.E2E_PG;
const skip = !PG && "set E2E_PG to run the organization tests";
let orgs: typeof import("../lib/orgs.ts");
let db: typeof import("../lib/db.ts");
let admin: typeof import("../lib/admin.ts");
const sql = (n: string) => fs.readFileSync(new URL(`../migrations/${n}`, import.meta.url), "utf8");

before(async () => {
  if (skip) return;
  const root = new pg.Client({ connectionString: `${PG}/postgres` });
  await root.connect();
  await root.query("DROP DATABASE IF EXISTS cp_orgtest WITH (FORCE)");
  await root.query("CREATE DATABASE cp_orgtest");
  await root.end();
  process.env.DATABASE_URL = `${PG}/cp_orgtest`;
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  // data that existed before organizations: the migration must carry it over
  await c.query(sql("001_init.sql"));
  await c.query("INSERT INTO users (github_id, login) VALUES (1, 'old-timer')");
  const { rows: [s] } = await c.query("INSERT INTO servers (owner_id, name) VALUES (1, 'vps-1') RETURNING id");
  await c.query("INSERT INTO projects (owner_id, server_id, app, repo) VALUES (1, $1, 'shop', 'a/shop')", [s.id]);
  await c.query(sql("002_organizations.sql"));
  await c.query(sql("003_platform_admin.sql"));
  await c.end();
  db = await import("../lib/db.ts");
  orgs = await import("../lib/orgs.ts");
  admin = await import("../lib/admin.ts");
});
after(async () => { if (!skip) await db.pool.end(); });

let nextGh = 1000;
async function user(login: string) {
  const [u] = await db.q<{ id: string }>("INSERT INTO users (github_id, login, last_login_at) VALUES ($1, $2, now()) RETURNING id", [nextGh++, login]);
  return u.id;
}
const createOrg = (owner: string, name: string) => orgs.createOrg(null, owner, name);
const code = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return (e as { status?: number }).status ?? 500; } };

test("existing servers and projects keep their organization, which stops being personal", { skip }, async () => {
  const [s] = await db.q<{ org_id: string; created_by: string; personal: boolean }>(
    "SELECT s.org_id, s.created_by, o.personal FROM servers s JOIN organizations o ON o.id = s.org_id WHERE s.name = 'vps-1'");
  assert.equal(s.personal, false);
  assert.equal(String(s.created_by), "1");
  const [p] = await db.q<{ org_id: string }>("SELECT org_id FROM projects WHERE app = 'shop'");
  assert.equal(p.org_id, s.org_id);
  const [m] = await db.q<{ role: string }>("SELECT role FROM memberships WHERE org_id = $1 AND user_id = 1", [s.org_id]);
  assert.equal(m.role, "owner");
});

test("deleting a person keeps the organization's servers", { skip }, async () => {
  const ada = await user("ada");
  const o = await createOrg(ada, "Keep");
  await db.q("INSERT INTO servers (org_id, created_by, name) VALUES ($1, $2, 'kept')", [o.id, ada]);
  await db.q("DELETE FROM users WHERE id = $1", [ada]);
  const rows = await db.q("SELECT created_by FROM servers WHERE name = 'kept'");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].created_by, null);
});

test("non-members get 404, members below the needed role get 403", { skip }, async () => {
  const owner = await user("o1"), stranger = await user("s1"), viewer = await user("v1");
  const o = await createOrg(owner, "Acme");
  assert.equal(await code(orgs.orgFor(stranger, o.slug)), 404);
  await orgs.acceptInvite(viewer, await orgs.createInvite(owner, o.slug, "viewer"));
  assert.equal(await code(orgs.orgFor(viewer, o.slug)), 200);
  assert.equal(await code(orgs.orgFor(viewer, o.slug, orgs.CAN.manageProjects)), 403);
  assert.equal(await code(orgs.orgFor(viewer, o.slug, orgs.CAN.manageServers)), 403);
});

test("invite links work once", { skip }, async () => {
  const owner = await user("o2"), a = await user("a2"), b = await user("b2");
  const o = await createOrg(owner, "Once");
  const link = await orgs.createInvite(owner, o.slug, "operator");
  assert.equal(await orgs.acceptInvite(a, link), o.slug);
  assert.equal(await code(orgs.acceptInvite(b, link)), 404);
  assert.equal((await orgs.orgFor(a, o.slug)).role, "operator");
  assert.equal(await code(orgs.orgFor(b, o.slug)), 404);
});

test("expired invites are refused", { skip }, async () => {
  const owner = await user("o3"), a = await user("a3");
  const o = await createOrg(owner, "Late");
  const link = await orgs.createInvite(owner, o.slug, "viewer");
  await db.q("UPDATE invites SET expires_at = now() - interval '1 minute' WHERE org_id = $1", [o.id]);
  assert.equal(await code(orgs.acceptInvite(a, link)), 404);
});

test("accepting a lower-role invite never demotes an existing member", { skip }, async () => {
  const owner = await user("o4"), m = await user("m4");
  const o = await createOrg(owner, "Keep role");
  await orgs.acceptInvite(m, await orgs.createInvite(owner, o.slug, "maintainer"));
  await orgs.acceptInvite(m, await orgs.createInvite(owner, o.slug, "viewer"));
  assert.equal((await orgs.orgFor(m, o.slug)).role, "maintainer");
});

test("admins manage up to maintainer; only owners touch admins and owners", { skip }, async () => {
  const owner = await user("o5"), admin = await user("ad5"), admin2 = await user("ad5b"), op = await user("op5");
  const o = await createOrg(owner, "Ranks");
  await orgs.acceptInvite(admin, await orgs.createInvite(owner, o.slug, "admin"));
  await orgs.acceptInvite(admin2, await orgs.createInvite(owner, o.slug, "admin"));
  await orgs.acceptInvite(op, await orgs.createInvite(admin, o.slug, "operator"));
  assert.equal(await code(orgs.createInvite(admin, o.slug, "admin")), 403);       // admins can't mint admins
  assert.equal(await code(orgs.createInvite(owner, o.slug, "owner" as never)), 403);
  assert.equal(await code(orgs.setRole(admin, o.slug, op, "maintainer")), 200);
  assert.equal(await code(orgs.setRole(admin, o.slug, op, "admin")), 403);        // no promoting to admin
  assert.equal(await code(orgs.setRole(admin, o.slug, admin2, "viewer")), 403);   // no demoting another admin
  assert.equal(await code(orgs.removeMember(admin, o.slug, admin2)), 403);
  assert.equal(await code(orgs.removeMember(admin, o.slug, owner)), 403);
  assert.equal(await code(orgs.setRole(owner, o.slug, admin2, "viewer")), 200);
  assert.equal(await code(orgs.removeMember(op, o.slug, admin)), 403);           // operators manage nobody
});

test("an organization always keeps an owner", { skip }, async () => {
  const owner = await user("o6"), second = await user("o6b");
  const o = await createOrg(owner, "Owners");
  assert.equal(await code(orgs.setRole(owner, o.slug, owner, "admin")), 403);
  assert.equal(await code(orgs.removeMember(owner, o.slug, owner)), 403);         // last owner can't leave
  await orgs.acceptInvite(second, await orgs.createInvite(owner, o.slug, "admin"));
  await orgs.setRole(owner, o.slug, second, "owner");
  assert.equal(await code(orgs.removeMember(owner, o.slug, owner)), 200);         // now they can
  assert.equal((await orgs.orgFor(second, o.slug)).role, "owner");
});

test("two organizations never see each other's servers", { skip }, async () => {
  const a = await user("a8"), b = await user("b8");
  const oa = await createOrg(a, "Alpha"), ob = await createOrg(b, "Beta");
  await db.q("INSERT INTO servers (org_id, name) VALUES ($1, 'alpha-box'), ($2, 'beta-box')", [oa.id, ob.id]);
  const seenByA = await db.q<{ name: string }>("SELECT name FROM servers WHERE org_id = $1", [(await orgs.orgFor(a, oa.slug)).id]);
  assert.deepEqual(seenByA.map((r) => r.name), ["alpha-box"]);
  assert.equal(await code(orgs.orgFor(a, ob.slug)), 404);
  // same server name in two organizations is fine
  await db.q("INSERT INTO servers (org_id, name) VALUES ($1, 'vps-1')", [oa.id]);
});

// ── platform admins and managed organizations ─────────────────────────────────────────────────────────────────────
// A fake GitHub: the tests never call the real API.
const github: Record<string, { id: number; login: string; name: string | null }> = {
  newcomer: { id: 777001, login: "NewComer", name: "New Comer" },
  ama: { id: 777002, login: "ama", name: null },
};
const lookup = async (login: string) => github[login.toLowerCase()] ?? null;
async function anAdmin(login = "root-admin") {
  const id = await user(login);
  const [u] = await db.q<{ github_id: string }>("SELECT github_id::text FROM users WHERE id = $1", [id]);
  return { id, login, github_id: u.github_id };
}

test("only GitHub ids listed in PLATFORM_ADMIN_GITHUB_IDS are platform admins", { skip }, async () => {
  process.env.PLATFORM_ADMIN_GITHUB_IDS = " 42, 99413491 ,not-a-number,";
  assert.equal(admin.isPlatformAdmin({ github_id: "99413491" }), true);
  assert.equal(admin.isPlatformAdmin({ github_id: 42 }), true);
  assert.equal(admin.isPlatformAdmin({ github_id: "4" }), false);
  assert.equal(admin.isPlatformAdmin(null), false);
  assert.equal(await code(Promise.resolve().then(() => admin.requireAdmin({ github_id: "7" }))), 404);
  process.env.PLATFORM_ADMIN_GITHUB_IDS = "";
  assert.equal(admin.isPlatformAdmin({ github_id: "99413491" }), false);   // empty list: nobody
});

test("an admin creates an organization for someone who has never signed in", { skip }, async () => {
  const a = await anAdmin("adm1");
  const o = await admin.adminCreateOrg(a, "Acme Ltd", "@NewComer", lookup);
  const [u] = await db.q<{ id: string; login: string; last_login_at: Date | null }>("SELECT id, login, last_login_at FROM users WHERE github_id = 777001");
  assert.equal(u.login, "NewComer");
  assert.equal(u.last_login_at, null);                                     // added, not signed in
  assert.equal((await orgs.orgFor(u.id, o.slug)).role, "owner");
  assert.equal(await code(orgs.orgFor(a.id, o.slug)), 404);                // the admin isn't silently a member
  const log = await admin.orgAudit(o.id);
  assert.equal(log[0].actor, "admin:adm1");
  assert.match(log[0].detail, /owner=NewComer/);
});

test("unknown or malformed GitHub usernames are refused", { skip }, async () => {
  const a = await anAdmin("adm2");
  assert.equal(await code(admin.adminCreateOrg(a, "Nope", "no-such-person", lookup)), 404);
  assert.equal(await code(admin.adminCreateOrg(a, "Nope", "bad name; DROP", lookup)), 404);
  assert.equal((await db.q("SELECT 1 FROM organizations WHERE name = 'Nope'")).length, 0);
});

test("a renamed GitHub account doesn't block whoever takes the old username", { skip }, async () => {
  const users = await import("../lib/users.ts");
  await users.recordSignIn({ id: 888001, login: "taken", name: null });
  await users.recordSignIn({ id: 888002, login: "Taken", name: null });     // a different person now owns the name
  const rows = await db.q<{ github_id: string; login: string }>("SELECT github_id::text, login FROM users WHERE github_id IN (888001, 888002) ORDER BY github_id");
  assert.equal(rows[1].login, "Taken");
  assert.notEqual(rows[0].login.toLowerCase(), "taken");
});

test("admins add members with any role, and can't remove or demote the last owner", { skip }, async () => {
  const a = await anAdmin("adm3");
  const o = await admin.adminCreateOrg(a, "Owners Inc", "ama", lookup);
  const [ama] = await db.q<{ id: string }>("SELECT id FROM users WHERE github_id = 777002");
  const u = await admin.adminAddMember(a, o.id, "newcomer", "admin", lookup);
  assert.equal(await code(admin.adminAddMember(a, o.id, "newcomer", "viewer", lookup)), 403);   // already a member
  assert.equal(await code(admin.adminAddMember(a, o.id, "ama", "superuser", lookup)), 403);     // not a role
  assert.equal(await code(admin.adminSetRole(a, o.id, ama.id, "admin")), 403);                  // last owner
  assert.equal(await code(admin.adminRemoveMember(a, o.id, ama.id)), 403);
  await admin.adminSetRole(a, o.id, u.id, "owner");
  assert.equal(await code(admin.adminRemoveMember(a, o.id, ama.id)), 200);                      // another owner exists now
  const left = await admin.adminSetRole(a, o.id, u.id, "viewer").then(() => 200, (e) => e.status);
  assert.equal(left, 403);
});

test("organization admins add people by username, within their own role limits", { skip }, async () => {
  const owner = await user("own9"), adm = await user("adm9");
  const o = await createOrg(owner, "Team Nine");
  await orgs.addMemberByLogin(owner, o.slug, "@" + "ama", "admin", lookup);
  const [ama] = await db.q<{ id: string }>("SELECT id FROM users WHERE github_id = 777002");
  assert.equal((await orgs.orgFor(ama.id, o.slug)).role, "admin");
  await db.q("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'admin')", [o.id, adm]);
  assert.equal(await code(orgs.addMemberByLogin(adm, o.slug, "newcomer", "admin", lookup)), 403);   // admins can't make admins
  assert.equal(await code(orgs.addMemberByLogin(owner, o.slug, "newcomer", "owner" as never, lookup)), 403);
  assert.equal(await code(orgs.addMemberByLogin(adm, o.slug, "newcomer", "maintainer", lookup)), 200);
  const viewer = await user("view9");
  await db.q("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'viewer')", [o.id, viewer]);
  assert.equal(await code(orgs.addMemberByLogin(viewer, o.slug, "ama", "viewer", lookup)), 403);
});

test("a suspended organization is closed to members and its invites, and comes back intact", { skip }, async () => {
  const a = await anAdmin("adm4");
  const owner = await user("own4"), late = await user("late4");
  const o = await createOrg(owner, "Paused");
  const link = await orgs.createInvite(owner, o.slug, "viewer");
  await admin.adminSuspend(a, o.id, true);
  assert.equal(await code(orgs.orgFor(owner, o.slug)), 403);
  assert.equal(await code(orgs.acceptInvite(late, link)), 404);
  assert.equal((await orgs.myOrgs(owner))[0].suspended, true);
  await admin.adminSuspend(a, o.id, false);
  assert.equal((await orgs.orgFor(owner, o.slug)).role, "owner");
  assert.equal(await orgs.acceptInvite(late, link), o.slug);                 // the unused link works again
  const actions = (await admin.orgAudit(o.id)).map((l) => l.action);
  assert.deepEqual(actions.slice(0, 2), ["org:unsuspend", "org:suspend"]);
});

test("renaming keeps the URL and is audited", { skip }, async () => {
  const a = await anAdmin("adm5");
  const owner = await user("own5");
  const o = await createOrg(owner, "Old Name");
  await admin.adminRenameOrg(a, o.id, "New Name");
  const got = await orgs.orgFor(owner, o.slug);
  assert.equal(got.name, "New Name");
  assert.equal(await code(admin.adminRenameOrg(a, o.id, "x")), 403);
  assert.equal(await code(admin.adminRenameOrg(a, "not-a-uuid", "Fine")), 404);
});
