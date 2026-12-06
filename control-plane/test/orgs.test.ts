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
const sql = (n: string) => fs.readFileSync(new URL(`../migrations/${n}`, import.meta.url), "utf8");

before(async () => {
  if (skip) return;
  const admin = new pg.Client({ connectionString: `${PG}/postgres` });
  await admin.connect();
  await admin.query("DROP DATABASE IF EXISTS cp_orgtest WITH (FORCE)");
  await admin.query("CREATE DATABASE cp_orgtest");
  await admin.end();
  process.env.DATABASE_URL = `${PG}/cp_orgtest`;
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  // data that existed before organizations: the migration must carry it over
  await c.query(sql("001_init.sql"));
  await c.query("INSERT INTO users (github_id, login) VALUES (1, 'old-timer')");
  const { rows: [s] } = await c.query("INSERT INTO servers (owner_id, name) VALUES (1, 'vps-1') RETURNING id");
  await c.query("INSERT INTO projects (owner_id, server_id, app, repo) VALUES (1, $1, 'shop', 'a/shop')", [s.id]);
  await c.query(sql("002_organizations.sql"));
  await c.end();
  db = await import("../lib/db.ts");
  orgs = await import("../lib/orgs.ts");
});
after(async () => { if (!skip) await db.pool.end(); });

async function user(login: string) {
  const [u] = await db.q<{ id: string }>("INSERT INTO users (github_id, login) VALUES ((random()*1e9)::bigint, $1) RETURNING id", [login]);
  await orgs.ensurePersonalOrg(u.id, login);
  return u.id;
}
const code = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return (e as { status?: number }).status ?? 500; } };

test("existing servers and projects move into their creator's personal organization", { skip }, async () => {
  const [s] = await db.q<{ org_id: string; created_by: string; personal: boolean }>(
    "SELECT s.org_id, s.created_by, o.personal FROM servers s JOIN organizations o ON o.id = s.org_id WHERE s.name = 'vps-1'");
  assert.equal(s.personal, true);
  assert.equal(String(s.created_by), "1");
  const [p] = await db.q<{ org_id: string }>("SELECT org_id FROM projects WHERE app = 'shop'");
  assert.equal(p.org_id, s.org_id);
  const [m] = await db.q<{ role: string }>("SELECT role FROM memberships WHERE org_id = $1 AND user_id = 1", [s.org_id]);
  assert.equal(m.role, "owner");
});

test("deleting a person keeps the organization's servers", { skip }, async () => {
  const ada = await user("ada");
  const o = await orgs.createOrg(ada, "Keep");
  await db.q("INSERT INTO servers (org_id, created_by, name) VALUES ($1, $2, 'kept')", [o.id, ada]);
  await db.q("DELETE FROM users WHERE id = $1", [ada]);
  const rows = await db.q("SELECT created_by FROM servers WHERE name = 'kept'");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].created_by, null);
});

test("everyone gets one personal organization, as owner", { skip }, async () => {
  const id = await user("kofi");
  await orgs.ensurePersonalOrg(id, "kofi");             // idempotent
  const mine = await orgs.myOrgs(id);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].personal, true);
  assert.equal(mine[0].role, "owner");
});

test("non-members get 404, members below the needed role get 403", { skip }, async () => {
  const owner = await user("o1"), stranger = await user("s1"), viewer = await user("v1");
  const o = await orgs.createOrg(owner, "Acme");
  assert.equal(await code(orgs.orgFor(stranger, o.slug)), 404);
  await orgs.acceptInvite(viewer, await orgs.createInvite(owner, o.slug, "viewer"));
  assert.equal(await code(orgs.orgFor(viewer, o.slug)), 200);
  assert.equal(await code(orgs.orgFor(viewer, o.slug, orgs.CAN.manageProjects)), 403);
  assert.equal(await code(orgs.orgFor(viewer, o.slug, orgs.CAN.manageServers)), 403);
});

test("invite links work once", { skip }, async () => {
  const owner = await user("o2"), a = await user("a2"), b = await user("b2");
  const o = await orgs.createOrg(owner, "Once");
  const link = await orgs.createInvite(owner, o.slug, "operator");
  assert.equal(await orgs.acceptInvite(a, link), o.slug);
  assert.equal(await code(orgs.acceptInvite(b, link)), 404);
  assert.equal((await orgs.orgFor(a, o.slug)).role, "operator");
  assert.equal(await code(orgs.orgFor(b, o.slug)), 404);
});

test("expired invites are refused", { skip }, async () => {
  const owner = await user("o3"), a = await user("a3");
  const o = await orgs.createOrg(owner, "Late");
  const link = await orgs.createInvite(owner, o.slug, "viewer");
  await db.q("UPDATE invites SET expires_at = now() - interval '1 minute' WHERE org_id = $1", [o.id]);
  assert.equal(await code(orgs.acceptInvite(a, link)), 404);
});

test("accepting a lower-role invite never demotes an existing member", { skip }, async () => {
  const owner = await user("o4"), m = await user("m4");
  const o = await orgs.createOrg(owner, "Keep role");
  await orgs.acceptInvite(m, await orgs.createInvite(owner, o.slug, "maintainer"));
  await orgs.acceptInvite(m, await orgs.createInvite(owner, o.slug, "viewer"));
  assert.equal((await orgs.orgFor(m, o.slug)).role, "maintainer");
});

test("admins manage up to maintainer; only owners touch admins and owners", { skip }, async () => {
  const owner = await user("o5"), admin = await user("ad5"), admin2 = await user("ad5b"), op = await user("op5");
  const o = await orgs.createOrg(owner, "Ranks");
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
  const o = await orgs.createOrg(owner, "Owners");
  assert.equal(await code(orgs.setRole(owner, o.slug, owner, "admin")), 403);
  assert.equal(await code(orgs.removeMember(owner, o.slug, owner)), 403);         // last owner can't leave
  await orgs.acceptInvite(second, await orgs.createInvite(owner, o.slug, "admin"));
  await orgs.setRole(owner, o.slug, second, "owner");
  assert.equal(await code(orgs.removeMember(owner, o.slug, owner)), 200);         // now they can
  assert.equal((await orgs.orgFor(second, o.slug)).role, "owner");
});

test("personal organizations can't take members or be left", { skip }, async () => {
  const me = await user("p7");
  const [personal] = await orgs.myOrgs(me);
  assert.equal(await code(orgs.createInvite(me, personal.slug, "viewer")), 403);
  assert.equal(await code(orgs.removeMember(me, personal.slug, me)), 403);
});

test("two organizations never see each other's servers", { skip }, async () => {
  const a = await user("a8"), b = await user("b8");
  const oa = await orgs.createOrg(a, "Alpha"), ob = await orgs.createOrg(b, "Beta");
  await db.q("INSERT INTO servers (org_id, name) VALUES ($1, 'alpha-box'), ($2, 'beta-box')", [oa.id, ob.id]);
  const seenByA = await db.q<{ name: string }>("SELECT name FROM servers WHERE org_id = $1", [(await orgs.orgFor(a, oa.slug)).id]);
  assert.deepEqual(seenByA.map((r) => r.name), ["alpha-box"]);
  assert.equal(await code(orgs.orgFor(a, ob.slug)), 404);
  // same server name in two organizations is fine
  await db.q("INSERT INTO servers (org_id, name) VALUES ($1, 'vps-1')", [oa.id]);
});
