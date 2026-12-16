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
let vars: typeof import("../lib/vars.ts");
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
  await c.query(sql("004_variables.sql"));
  await c.query(sql("005_databases.sql"));
  await c.query(sql("006_preview_access.sql"));
  await c.query(sql("007_preview_access_layers.sql"));
  await c.query(sql("008_members_only_previews.sql"));
  await c.query(sql("009_multi_env_access.sql"));
  await c.query(sql("010_pr_variables.sql"));
  await c.query(sql("011_tracked_branches.sql"));
  await c.query(sql("012_server_metrics.sql"));
  await c.query(sql("013_repo_lookup_pull_token.sql"));
  await c.query(sql("014_registry_login.sql"));
  await c.query(sql("015_logs.sql"));
  await c.query(sql("016_preview_signin_overrides.sql"));
  await c.query(sql("017_repo_cleaning_sql_and_failure_logs.sql"));
  await c.end();
  db = await import("../lib/db.ts");
  orgs = await import("../lib/orgs.ts");
  admin = await import("../lib/admin.ts");
  vars = await import("../lib/vars.ts");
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

// ── variables and secrets ───────────────────────────────────────────────────────────────────────────────────────────
import { generateKeyPairSync } from "node:crypto";

async function projectWithServer(role: "maintainer" | "admin" | "operator" | "viewer") {
  const owner = await user(`vo-${nextGh}`), member = await user(`vm-${nextGh}`);
  const o = await createOrg(owner, `Vars ${nextGh}`);
  await db.q("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, $3)", [o.id, member, role]);
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const k = vars.keyIdFor(publicKey.export({ type: "spki", format: "pem" }).toString());
  const [s] = await db.q<{ id: string }>("INSERT INTO servers (org_id, name, enc_pubkey, enc_key_id) VALUES ($1, 'box', $2, $3) RETURNING id", [o.id, k.pem, k.id]);
  const [p] = await db.q<{ id: string }>("INSERT INTO projects (org_id, server_id, app, repo) VALUES ($1, $2, 'shop', 'a/shop') RETURNING id", [o.id, s.id]);
  const org = await orgs.orgFor(member, o.slug);
  return { org, member, p: await vars.projectIn(org, p.id), keyId: k.id };
}
const SEALED = "v1.QUJD.AAAAAAAAAAAAAAAA.REVG";

test("maintainers manage preview/staging variables, only admins touch prod and common", { skip }, async () => {
  const m = await projectWithServer("maintainer");
  await vars.setPlain(m.org, m.p, m.member, "m", "preview", "LOG_LEVEL", "debug");
  await vars.setPlain(m.org, m.p, m.member, "m", "staging.api", "LOG_LEVEL", "info");
  assert.equal(await code(vars.setPlain(m.org, m.p, m.member, "m", "prod", "LOG_LEVEL", "warn")), 403);
  assert.equal(await code(vars.setPlain(m.org, m.p, m.member, "m", "common", "X", "1")), 403);
  assert.equal(await code(vars.setSecret(m.org, m.p, m.member, "m", "prod", "KEY", SEALED, m.keyId)), 403);
  const a = await projectWithServer("admin");
  await vars.setSecret(a.org, a.p, a.member, "a", "prod", "STRIPE_KEY", SEALED, a.keyId);
  const op = await projectWithServer("operator");
  assert.equal(await code(vars.setPlain(op.org, op.p, op.member, "o", "preview", "X", "1")), 403);
});

test("bad names, scopes, values and platform-owned names are refused", { skip }, async () => {
  const a = await projectWithServer("admin");
  const set = (scope: string, name: string, v: string) => code(vars.setPlain(a.org, a.p, a.member, "a", scope, name, v));
  assert.equal(await set("preview", "1BAD", "x"), 403);
  assert.equal(await set("preview", "PORT", "1"), 403);                 // set by the platform
  assert.equal(await set("../etc", "X", "x"), 403);
  assert.equal(await set("qa", "X", "x"), 403);
  assert.equal(await set("preview", "X", "two\nlines"), 403);
  assert.equal(await set("preview", "X", "it's $5"), 403);              // can't be written literally
  assert.equal(await set("preview", "X", "it's fine"), 200);
  assert.equal(await set("preview", "Y", "$HOME stays literal"), 200);
});

test("secrets must be sealed to the server's current key and well-formed", { skip }, async () => {
  const a = await projectWithServer("admin");
  assert.equal(await code(vars.setSecret(a.org, a.p, a.member, "a", "prod", "K", SEALED, "0000000000000000")), 403);
  assert.equal(await code(vars.setSecret(a.org, a.p, a.member, "a", "prod", "K", "plaintext-password", a.keyId)), 403);
  await vars.setSecret(a.org, a.p, a.member, "a", "prod", "K", SEALED, a.keyId);
  const [row] = await vars.listVars(a.p.id);
  assert.equal(row.secret, true);
  assert.equal(row.value, null);                                         // the list never carries secret material
  assert.equal((row as Record<string, unknown>).sealed, undefined);
});

test("pasted variables are saved together or not at all, with the same rules as one at a time", { skip }, async () => {
  const m = await projectWithServer("maintainer");
  const before = (await db.q<{ v: number }>("SELECT vars_version AS v FROM projects WHERE id = $1", [m.p.id]))[0].v;
  await vars.setMany(m.org, m.p, m.member, "m", "preview", [
    { name: "TZ", secret: false, value: "UTC" }, { name: "JWT_SECRET", secret: true, sealed: SEALED, keyId: m.keyId }]);
  const rows = await vars.listVars(m.p.id);
  assert.deepEqual(rows.map((r) => [r.name, r.secret, r.value]).sort(), [["JWT_SECRET", true, null], ["TZ", false, "UTC"]]);
  const after = (await db.q<{ v: number }>("SELECT vars_version AS v FROM projects WHERE id = $1", [m.p.id]))[0].v;
  assert.equal(after, before + 1);                                       // one change, one delivery
  // one bad item (a platform name, a secret sealed to another key, a value that can't be written, a repeat) saves nothing
  for (const bad of [{ name: "PORT", secret: false, value: "1" }, { name: "K", secret: true, sealed: SEALED, keyId: "0000000000000000" },
                     { name: "X", secret: false, value: "it's $5" }, { name: "NEW", secret: false, value: "2" }]) {
    assert.equal(await code(vars.setMany(m.org, m.p, m.member, "m", "preview", [{ name: "NEW", secret: false, value: "1" }, bad])), 403);
  }
  assert.equal((await vars.listVars(m.p.id)).some((r) => r.name === "NEW"), false);
  assert.equal(await code(vars.setMany(m.org, m.p, m.member, "m", "prod", [{ name: "A", secret: false, value: "1" }])), 403);  // role still applies
});

test("logs: maintainers read previews, only admins production, only running environments, newest request kept", { skip }, async () => {
  const logs = await import("../lib/logs");
  const m = await projectWithServer("maintainer");
  const live = (env: string) => db.q("INSERT INTO jobs (project_id, server_id, action, env, status, finished_at) VALUES ($1, $2, 'deploy', $3, 'succeeded', now())",
    [m.p.id, m.p.server_id, env]);
  await live("pr-3"); await live("prod");
  assert.equal(await code(logs.requestLogs(m.org, m.p, "m", "pr-9")), 403);          // not running
  assert.equal(await code(logs.requestLogs(m.org, m.p, "m", "prod")), 403);          // production needs an admin
  assert.equal(await code(logs.requestLogs(m.org, m.p, "m", "pr-3", "", 5000)), 403); // line counts are fixed
  const first = await logs.requestLogs(m.org, m.p, "m", "pr-3");
  await db.q("UPDATE jobs SET status = 'succeeded', output = 'old lines' WHERE id = $1", [first]);
  const second = await logs.requestLogs(m.org, m.p, "m", "pr-3", "api", 100);
  const rows = await db.q<{ id: string }>("SELECT id FROM jobs WHERE project_id = $1 AND action = 'logs'", [m.p.id]);
  assert.deepEqual(rows.map((r) => r.id), [second]);                                // the old answer is gone
  assert.deepEqual((await logs.latestLogs(m.p, "pr-3"))?.params, { service: "api", lines: 100 });
  const a = await projectWithServer("admin");
  await db.q("INSERT INTO jobs (project_id, server_id, action, env, status, finished_at) VALUES ($1, $2, 'deploy', 'prod', 'succeeded', now())", [a.p.id, a.p.server_id]);
  assert.ok(await logs.requestLogs(a.org, a.p, "a", "prod"));
});

test("sign-in overrides: admins only; a preview opens for a fixed time, never production, and the server is told", { skip }, async () => {
  const dbs = await import("../lib/databases");
  const m = await projectWithServer("maintainer");
  assert.equal(await code(dbs.setPreviewAuthLocked(m.org, m.p, "m", true)), 403);
  assert.equal(await code(dbs.setPreviewPublic(m.org, m.p, "m", "pr-3", 24)), 403);
  const a = await projectWithServer("admin");
  await dbs.setPreviewAuthLocked(a.org, a.p, "a", true);
  for (const [env, h] of [["prod", 24], ["staging", 24], ["pr-3", 5], ["pr-3", 10000]] as const)
    assert.equal(await code(dbs.setPreviewPublic(a.org, a.p, "a", env, h)), 403);
  await dbs.setPreviewPublic(a.org, a.p, "a", "pr-3", 24);
  const [row] = await db.q<{ preview_auth_locked: boolean; preview_public: Record<string, string> }>(
    "SELECT preview_auth_locked, preview_public FROM projects WHERE id = $1", [a.p.id]);
  assert.equal(row.preview_auth_locked, true);
  const until = new Date(row.preview_public["pr-3"]).getTime() - Date.now();
  assert.ok(until > 23.9 * 3600_000 && until <= 24 * 3600_000);
  const [job] = await db.q<{ params: { op: string; auth_locked: boolean; public: Record<string, string> } }>(
    "SELECT params FROM jobs WHERE project_id = $1 AND action = 'db' ORDER BY created_at DESC LIMIT 1", [a.p.id]);
  assert.equal(job.params.op, "settings");
  assert.equal(job.params.auth_locked, true);
  assert.ok(job.params.public["pr-3"]);
  await dbs.setPreviewPublic(a.org, a.p, "a", "pr-3", 0);                     // closed again
  const [after] = await db.q<{ preview_public: Record<string, string> }>("SELECT preview_public FROM projects WHERE id = $1", [a.p.id]);
  assert.deepEqual(after.preview_public, {});
});

test("changes bump the version and queue exactly one delivery with the latest values", { skip }, async () => {
  const a = await projectWithServer("admin");
  await vars.setPlain(a.org, a.p, a.member, "a", "preview", "A", "1");
  await vars.setPlain(a.org, a.p, a.member, "a", "preview", "B", "2");
  await vars.deleteVar(a.org, a.p, "a", "preview", "A");
  const queued = await db.q("SELECT 1 FROM jobs WHERE project_id = $1 AND action = 'sync-vars' AND status = 'queued'", [a.p.id]);
  assert.equal(queued.length, 1);
  const payload = await vars.varsPayload(a.p.id);
  assert.equal(payload.version, 3);
  assert.deepEqual(payload.vars.map((v) => v.name), ["B"]);
  assert.equal(await code(vars.deleteVar(a.org, a.p, "a", "preview", "A")), 404);
  const log = await db.q<{ action: string }>("SELECT action FROM audit WHERE org_id = $1 AND action LIKE 'var:%'", [a.org.id]);
  assert.equal(log.length, 3);
});

test("the agent's delivery report marks the version applied", { skip }, async () => {
  const a = await projectWithServer("admin");
  const jobsLib = await import("../lib/jobs.ts");
  await vars.setPlain(a.org, a.p, a.member, "a", "preview", "A", "1");
  const job = await jobsLib.claimJob(a.p.server_id);
  assert.equal(job.action, "sync-vars");
  assert.equal(job.vars.vars[0].name, "A");
  await vars.setPlain(a.org, a.p, a.member, "a", "preview", "B", "2");   // changed again while delivering
  await jobsLib.reportJob(a.p.server_id, job.id, { status: "succeeded", output: "ok" });
  const p = await vars.projectIn(a.org, a.p.id);
  assert.equal(p.vars_applied, 1);
  assert.equal(p.vars_version, 2);                                       // still pending: a new delivery is queued
  assert.equal((await db.q("SELECT 1 FROM jobs WHERE project_id = $1 AND status = 'queued'", [a.p.id])).length, 1);
});

test("one pull request can have its own variables; they go when its preview is removed", { skip }, async () => {
  const m = await projectWithServer("maintainer");
  const jobsLib = await import("../lib/jobs.ts");
  await vars.setPlain(m.org, m.p, m.member, "m", "preview", "VERSION", "1");
  await vars.setPlain(m.org, m.p, m.member, "m", "pr-12", "VERSION", "2-beta");          // a maintainer may: it's a preview
  await vars.setPlain(m.org, m.p, m.member, "m", "pr-12.api", "FEATURE_X", "on");
  await vars.setPlain(m.org, m.p, m.member, "m", "pr-120", "VERSION", "other");           // a different PR, untouched below
  for (const bad of ["pr-0", "pr-01", "pr-", "pr-12345678", "pr-x", "pr-12.", "PR-12"])
    assert.equal(await code(vars.setPlain(m.org, m.p, m.member, "m", bad, "X", "1")), 403, bad);
  await assert.rejects(db.q("INSERT INTO project_vars (project_id, scope, name, secret, value) VALUES ($1, 'pr-0', 'X', false, '1')", [m.p.id]));
  const scopes = (await vars.listVars(m.p.id)).map((v) => v.scope);
  assert.deepEqual(scopes.slice(0, 1), ["preview"]);                                     // the shared value lists first
  // the preview pr-12 is removed: its own variables follow, pr-120's stay, and the server is told
  await db.q("UPDATE jobs SET status = 'succeeded' WHERE project_id = $1", [m.p.id]);
  const [d] = await db.q<{ id: string }>(`INSERT INTO jobs (project_id, server_id, action, env, status, claimed_at)
    VALUES ($1, $2, 'destroy', 'pr-12', 'running', now()) RETURNING id`, [m.p.id, m.p.server_id]);
  assert.ok(await jobsLib.reportJob(m.p.server_id, d.id, { status: "succeeded", output: "removed" }));
  assert.deepEqual((await vars.listVars(m.p.id)).map((v) => `${v.scope}/${v.name}`).sort(), ["pr-120/VERSION", "preview/VERSION"]);
  assert.equal((await db.q("SELECT 1 FROM jobs WHERE project_id = $1 AND action = 'sync-vars' AND status = 'queued'", [m.p.id])).length, 1);
  const [log] = await db.q<{ detail: string }>("SELECT detail FROM audit WHERE org_id = $1 AND actor = 'control-plane' ORDER BY id DESC LIMIT 1", [m.org.id]);
  assert.match(log.detail, /pr-12: 2 variable/);
});

test("a workflow finds its project by repository and app; a pull token lives only until the agent claims the job", { skip }, async () => {
  const rp = await import("../lib/repo-project.ts");
  const jobsLib = await import("../lib/jobs.ts");
  const a = await projectWithServer("admin");
  await db.q("UPDATE projects SET repo = 'Lookup/Shop' WHERE id = $1", [a.p.id]);
  const found = await rp.projectForRepo("lookup/SHOP", { app: "shop" });                // GitHub names are case-insensitive
  assert.ok(!Array.isArray(found) && found.id === a.p.id);
  assert.deepEqual(((await rp.projectForRepo("evil/fork", { app: "shop" })) as [number, string])[0], 403);
  assert.deepEqual(((await rp.projectForRepo("Lookup/Shop", { app: "nope" })) as [number, string])[0], 403);
  assert.deepEqual(((await rp.projectForRepo("Lookup/Shop", { app: "Bad Name" })) as [number, string])[0], 400);
  assert.deepEqual(((await rp.projectForRepo("evil/fork", { project: a.p.id })) as [number, string])[0], 403);   // the id doesn't help another repo
  const b = await projectWithServer("admin");                                           // the same repo + app on a second server
  await db.q("UPDATE projects SET repo = 'Lookup/Shop' WHERE id = $1", [b.p.id]);
  assert.deepEqual(((await rp.projectForRepo("Lookup/Shop", { app: "shop" })) as [number, string])[0], 409);
  assert.ok(!Array.isArray(await rp.projectForRepo("Lookup/Shop", { project: b.p.id })));   // INFRA_PROJECT_ID settles it
  assert.equal(rp.pullToken("ghs_" + "x".repeat(36)), "ghs_" + "x".repeat(36));
  for (const bad of ["", "ghs_short", "Bearer ghs_xxxxxxxxxxxxxxxxxxxxxxxxx", "ghs_" + "x".repeat(30) + ";rm", 42]) assert.equal(rp.pullToken(bad), null);
  await db.q(`INSERT INTO jobs (project_id, server_id, action, env, tag, bundle, pull_token) VALUES ($1, $2, 'deploy', 'pr-1', 't', 'eA==', $3)`,
    [a.p.id, a.p.server_id, "ghs_" + "y".repeat(36)]);
  const job = await jobsLib.claimJob(a.p.server_id);
  assert.equal(job.pull_token, "ghs_" + "y".repeat(36));                                // handed to the agent once…
  const [row] = await db.q<{ pull_token: string | null }>("SELECT pull_token FROM jobs WHERE id = $1", [job.id]);
  assert.equal(row.pull_token, null);                                                    // …and gone from the database
});

test("a private registry login: admins only, sealed only, sent with the variables, and removable", { skip }, async () => {
  const m = await projectWithServer("maintainer");
  const reg = { host: "docker.io", user: "kofi", sealed: SEALED, keyId: m.keyId };
  assert.equal(await code(vars.setRegistry(m.org, m.p, "m", reg)), 403);
  const a = await projectWithServer("admin");
  const ok = { ...reg, keyId: a.keyId };
  for (const bad of [{ ...ok, host: "evil host" }, { ...ok, user: "a b" }, { ...ok, sealed: "dckr_pat_plaintext" }, { ...ok, keyId: "old" }])
    assert.equal(await code(vars.setRegistry(a.org, a.p, "a", bad)), 403, JSON.stringify(bad));
  await vars.setRegistry(a.org, a.p, "a", { ...ok, host: "https://Registry.GitLab.com/v2/" });   // pasted as a URL: the host is kept
  const payload = await vars.varsPayload(a.p.id);
  assert.deepEqual(payload.registry, { host: "registry.gitlab.com", user: "kofi", sealed: SEALED, key_id: a.keyId });
  assert.equal((await db.q("SELECT 1 FROM jobs WHERE project_id = $1 AND action = 'sync-vars' AND status = 'queued'", [a.p.id])).length, 1);
  await vars.setRegistry(a.org, a.p, "a", { host: "", user: "", sealed: "", keyId: "" });
  assert.equal((await vars.varsPayload(a.p.id)).registry, null);                                  // the server forgets it
  await assert.rejects(db.q("UPDATE projects SET registry_host = 'bad host' WHERE id = $1", [a.p.id]));
});

test("server keys must be RSA of at least 3072 bits", { skip }, async () => {
  const small = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString();
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" }).toString();
  assert.throws(() => vars.keyIdFor(small), /3072/);
  assert.throws(() => vars.keyIdFor(ec), /RSA/);
  assert.throws(() => vars.keyIdFor("garbage"));
});

test("live environments: deployed and not destroyed since", { skip }, async () => {
  const a = await projectWithServer("admin");
  const add = (action: string, env: string, mins: number) => db.q(
    `INSERT INTO jobs (project_id, server_id, action, env, status, url, finished_at) VALUES ($1, $2, $3, $4, 'succeeded', 'https://x', now() - ($5 || ' minutes')::interval)`,
    [a.p.id, a.p.server_id, action, env, String(mins)]);
  await add("deploy", "prod", 30); await add("deploy", "pr-1", 20); await add("destroy", "pr-1", 10); await add("deploy", "pr-2", 5);
  assert.deepEqual((await vars.liveEnvs(a.p.id)).map((e) => e.env), ["prod", "pr-2"]);
});

// ── databases ───────────────────────────────────────────────────────────────────────────────────────────────────────
async function withEnvs(role: "maintainer" | "admin" | "operator" | "viewer", envs: string[]) {
  const x = await projectWithServer(role);
  for (const e of envs) await db.q(
    "INSERT INTO jobs (project_id, server_id, action, env, status, finished_at) VALUES ($1, $2, 'deploy', $3, 'succeeded', now())",
    [x.p.id, x.p.server_id, e]);
  return x;
}
const dbs = () => import("../lib/databases.ts");

test("database operations follow the roles, and prod data is never wiped or overwritten from the dashboard", { skip }, async () => {
  const d = await dbs();
  const m = await withEnvs("maintainer", ["prod", "staging", "develop", "pr-4"]);
  const act = (op: "info" | "create" | "wipe" | "seed" | "reset", env: string, from = "") => code(d.dbAction(m.org, m.p, "m", op, env, { from }));
  assert.equal(await act("info", "prod"), 200);
  assert.equal(await act("create", "pr-4"), 200);
  assert.equal(await act("wipe", "staging"), 200);
  assert.equal(await act("seed", "staging", "develop"), 200);
  assert.equal(await act("reset", "pr-4"), 200);                        // a preview is refilled from the preview data
  assert.equal(await act("seed", "pr-4", "staging"), 403);              // never copied into a preview
  assert.equal(await act("reset", "staging"), 403);
  assert.equal(await act("create", "prod"), 403);                       // admin only
  assert.equal(await act("seed", "staging", "prod"), 403);              // raw production data: never
  assert.equal(await act("wipe", "prod"), 403);
  assert.equal(await act("seed", "prod", "staging"), 403);
  assert.equal(await act("create", "pr-9"), 403);                       // not running
  assert.equal(await act("seed", "pr-4", "pr-4"), 403);
  const a = await withEnvs("admin", ["prod", "staging", "pr-2"]);
  assert.equal(await code(d.dbAction(a.org, a.p, "a", "seed", "staging", { from: "prod" })), 403);   // not even admins
  assert.equal(await code(d.dbAction(a.org, a.p, "a", "seed", "pr-2", { from: "prod" })), 403);
  assert.equal(await code(d.dbAction(a.org, a.p, "a", "wipe", "prod")), 403);   // not even admins
  const v = await withEnvs("viewer", ["staging"]);
  assert.equal(await code(d.dbAction(v.org, v.p, "v", "info", "staging")), 200);
  assert.equal(await code(d.dbAction(v.org, v.p, "v", "create", "staging")), 403);
  const [j] = await db.q<{ params: Record<string, string> }>("SELECT params FROM jobs WHERE project_id = $1 AND params->>'op' = 'seed'", [m.p.id]);
  assert.deepEqual(j.params, { op: "seed", env: "staging", from: "develop" });
});

test("database status comes from whichever job reported it last: deploys, database jobs or a check", { skip }, async () => {
  const d = await dbs();
  const a = await withEnvs("admin", ["pr-3"]);
  const st = (size: string) => JSON.stringify({ databases: [{ id: "web:DATABASE_URL", name: "x", created: true, exists: true, wiped: false, size,
    origin: "preview-data", origin_at: "2026-12-07T15:00:00Z" }] });
  const add = (action: string, params: unknown, result: string | null, ago: string) => db.q(
    `INSERT INTO jobs (project_id, server_id, action, env, params, status, result, finished_at)
     VALUES ($1, $2, $3, 'pr-3', $4, 'succeeded', $5, now() - $6::interval)`, [a.p.id, a.p.server_id, action, params, result, ago]);
  await add("db", { op: "info", env: "pr-3" }, st("1 MB"), "3 hours");
  await add("deploy", null, st("2 MB"), "2 hours");
  await add("db", { op: "template", env: "template" }, st("9 MB"), "1 hour");     // not this environment's state
  await add("redeploy", null, null, "30 minutes");                                 // an older agent: no status sent
  const [i] = (await d.lastInfo(a.p.id)).filter((x) => x.env === "pr-3");
  assert.equal(i.result.databases[0].size, "2 MB");
  assert.equal(i.result.databases[0].origin, "preview-data");
  await add("db", { op: "reset", env: "pr-3" }, st("3 MB"), "1 minute");
  assert.equal((await d.lastInfo(a.p.id)).find((x) => x.env === "pr-3")!.result.databases[0].size, "3 MB");
});

test("preview data: sources are validated, live sources need clean-up or an explicit 'no real data'", { skip }, async () => {
  const d = await dbs();
  const m = await withEnvs("maintainer", ["prod", "staging"]);
  const save = (x: Partial<import("../lib/databases.ts").PreviewInput>) =>
    code(d.setPreviewData(m.org, m.p, m.member, "m", { db: "", source: "empty", ...x } as never));
  assert.equal(await save({ source: "empty" }), 200);
  assert.equal(await save({ source: "env", from: "staging" }), 403);                 // no scrub, no "no real data"
  assert.equal(await save({ source: "env", from: "staging", noScrub: true }), 200);
  assert.equal(await save({ source: "env", from: "prod", scrub: "UPDATE u SET e = 'x'" }), 403);   // maintainer
  assert.equal(await save({ source: "env", from: "pr-1", noScrub: true }), 403);
  assert.equal(await save({ source: "url", sealed: SEALED, keyId: m.keyId }), 403);  // needs scrub or noScrub
  assert.equal(await save({ source: "url", sealed: SEALED, keyId: m.keyId, scrub: "DELETE FROM sessions" }), 200);
  assert.equal(await save({ source: "link", sealed: "https://plain.example.com/dump", keyId: m.keyId }), 403);  // not sealed
  assert.equal(await save({ source: "link", sealed: SEALED, keyId: "0000000000000000" }), 403);                // stale key
  assert.equal(await save({ source: "link", sealed: SEALED, keyId: m.keyId }), 200);
  const uid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const good = `https://abc123.public.blob.vercel-storage.com/uploads/${m.p.id}/${uid}-XyZ.enc`;
  assert.equal(await save({ source: "upload", uploadUrl: good, uploadId: uid, keyId: m.keyId }), 200);
  for (const bad of [`https://evil.com/uploads/${m.p.id}/${uid}.enc`, good.replace(m.p.id, "11111111-1111-1111-1111-111111111111"),
                     `http://abc123.public.blob.vercel-storage.com/uploads/${m.p.id}/${uid}.enc`, `${good}?x=1`])
    assert.equal(await save({ source: "upload", uploadUrl: bad, uploadId: uid, keyId: m.keyId }), 403, bad);
  const a = await withEnvs("admin", ["prod"]);
  assert.equal(await code(d.setPreviewData(a.org, a.p, a.member, "a", { db: "", source: "env", from: "prod", noScrub: true })), 403);  // prod: scrub required
  assert.equal(await code(d.setPreviewData(a.org, a.p, a.member, "a", { db: "", source: "env", from: "prod", scrub: "UPDATE u SET e='x'" })), 200);
});

test("cleaning SQL from the repo: only approved versions are used, an admin approves exactly what they read", { skip }, async () => {
  const d = await dbs();
  const r = await import("../lib/repo-sql.ts");
  const a = await withEnvs("admin", ["prod", "staging"]);
  const lastTemplate = async () => (await db.q<{ params: { scrub?: string; check?: string } }>(
    "SELECT params FROM jobs WHERE project_id = $1 AND env = 'template' ORDER BY created_at DESC LIMIT 1", [a.p.id]))[0].params;
  // what the workflow may send
  assert.equal(typeof r.parseFiles({ files: [{ db: "api:DATABASE_URL", scrub_file: "../etc/x.sql" }] }), "string");
  assert.equal(typeof r.parseFiles({ files: [{ db: "nope", scrub: "x" }] }), "string");
  assert.equal(typeof r.parseFiles({ files: [{ db: "api:DATABASE_URL", scrub: "x".repeat(100_001) }] }), "string");
  assert.equal(r.sqlBranch({ prod_branch: "", staging_branch: "release", develop_branch: "dev" }), "release");
  // a new version waits; the dashboard's SQL applies until it's approved
  await d.setPreviewData(a.org, a.p, a.member, "a", { db: "", source: "env", from: "prod", scrub: "UPDATE u SET e = 'dash'" });
  const files = [{ db: "api:DATABASE_URL", scrub_file: ".infradeploy/seed/scrub.sql", scrub: "UPDATE u SET e = 'repo'", check: "SELECT 1 WHERE false" }];
  assert.deepEqual(await r.receiveRepoSql(a.p.id, a.org.id, "abc123", files), ["api:DATABASE_URL"]);
  assert.deepEqual(await r.receiveRepoSql(a.p.id, a.org.id, "abc123", files), ["api:DATABASE_URL"]);   // same version: still one waiting
  await d.rebuildPreviewData(a.org, a.p, "a", "");
  assert.equal((await lastTemplate()).scrub, "UPDATE u SET e = 'dash'");
  // approving needs the admin role and the exact version read
  const [row] = await r.repoSql(a.p.id);
  const m = await withEnvs("maintainer", []);
  assert.equal(await code(r.approveRepoSql(m.org, a.p.id, m.member, "m", "api:DATABASE_URL", row.pending_hash!)), 403);
  assert.equal(await code(r.approveRepoSql(a.org, a.p.id, a.member, "a", "api:DATABASE_URL", "0".repeat(64))), 403);
  await r.approveRepoSql(a.org, a.p.id, a.member, "a", "api:DATABASE_URL", row.pending_hash!);
  // the approved repo SQL now wins over the form's, for the app's only database too
  await d.setPreviewData(a.org, a.p, a.member, "a", { db: "", source: "env", from: "prod", scrub: "UPDATE u SET e = 'form'" });
  assert.deepEqual([(await lastTemplate()).scrub, (await lastTemplate()).check], ["UPDATE u SET e = 'repo'", "SELECT 1 WHERE false"]);
  // a weaker version merged later changes nothing until approved
  assert.deepEqual(await r.receiveRepoSql(a.p.id, a.org.id, "def456", [{ db: "api:DATABASE_URL", scrub: "SELECT 1" }]), ["api:DATABASE_URL"]);
  await d.rebuildPreviewData(a.org, a.p, "a", "");
  assert.equal((await lastTemplate()).scrub, "UPDATE u SET e = 'repo'");
  // sending the approved version again clears what was waiting; removing the files waits for approval too
  assert.deepEqual(await r.receiveRepoSql(a.p.id, a.org.id, "abc999", files), []);
  assert.deepEqual(await r.receiveRepoSql(a.p.id, a.org.id, "fff000", []), ["api:DATABASE_URL"]);
  await d.rebuildPreviewData(a.org, a.p, "a", "");
  assert.equal((await lastTemplate()).scrub, "UPDATE u SET e = 'repo'");
  const [gone] = await r.repoSql(a.p.id);
  await r.approveRepoSql(a.org, a.p.id, a.member, "a", "api:DATABASE_URL", gone.pending_hash!);
  // the repo no longer provides it, and the dashboard's saved SQL is the form's last one
  await d.rebuildPreviewData(a.org, a.p, "a", "");
  assert.equal((await lastTemplate()).scrub, "UPDATE u SET e = 'form'");
  const audit = await db.q<{ action: string }>("SELECT action FROM audit WHERE org_id = $1 AND action LIKE 'db:repo-sql%'", [a.org.id]);
  assert.ok(audit.some((x) => x.action === "db:repo-sql-approved") && audit.some((x) => x.action === "db:repo-sql-received"));
});

test("a failed deploy keeps the app's output for a few days; nothing else does", { skip }, async () => {
  const jobsLib = await import("../lib/jobs.ts");
  const logs = await import("../lib/logs.ts");
  const m = await projectWithServer("maintainer");
  const job = async (action: string) => (await db.q<{ id: string }>(
    "INSERT INTO jobs (project_id, server_id, action, env, status, claimed_at) VALUES ($1, $2, $3, 'pr-8', 'running', now()) RETURNING id",
    [m.p.id, m.p.server_id, action]))[0].id;
  const failed = await job("deploy"), ok = await job("deploy"), sync = await job("sync-vars");
  await jobsLib.reportJob(m.p.server_id, failed, { status: "failed", output: "unhealthy", app_logs: "── api (Exited 1)\nboom" });
  await jobsLib.reportJob(m.p.server_id, ok, { status: "succeeded", output: "ok", app_logs: "ignored" });
  await jobsLib.reportJob(m.p.server_id, sync, { status: "failed", output: "x", app_logs: "ignored" });
  const rows = await db.q<{ id: string; app_logs: string | null }>("SELECT id, app_logs FROM jobs WHERE id = ANY($1)", [[failed, ok, sync]]);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.app_logs])), { [failed]: "── api (Exited 1)\nboom", [ok]: null, [sync]: null });
  assert.deepEqual((await logs.failureLogs(m.p.id)).map((f) => f.id), [failed]);
  await db.q("UPDATE jobs SET app_logs_until = now() - interval '1 minute' WHERE id = $1", [failed]);
  assert.deepEqual(await logs.failureLogs(m.p.id), []);
  await jobsLib.purgeFailureLogs();
  assert.equal((await db.q<{ app_logs: string | null }>("SELECT app_logs FROM jobs WHERE id = $1", [failed]))[0].app_logs, null);
});

test("preview data jobs carry only sealed values, and an upload is used once", { skip }, async () => {
  const d = await dbs();
  const m = await withEnvs("maintainer", ["staging"]);
  await d.setPreviewData(m.org, m.p, m.member, "m", { db: "", source: "url", sealed: SEALED, keyId: m.keyId, noScrub: true });
  const [j] = await db.q<{ params: Record<string, unknown> }>("SELECT params FROM jobs WHERE project_id = $1 AND env = 'template'", [m.p.id]);
  assert.deepEqual(j.params, { op: "template", source: "url", sealed: SEALED, key_id: m.keyId, no_scrub: true });
  assert.equal(await code(d.rebuildPreviewData(m.org, m.p, "m", "")), 200);
  const uid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  await d.setPreviewData(m.org, m.p, m.member, "m", { db: "", source: "upload", uploadId: uid, keyId: m.keyId,
    uploadUrl: `https://abc123.public.blob.vercel-storage.com/uploads/${m.p.id}/${uid}-Q.enc` });
  assert.equal(await code(d.rebuildPreviewData(m.org, m.p, "m", "")), 403);           // re-upload instead
  await d.setPreviewData(m.org, m.p, m.member, "m", { db: "", source: "empty" });
  const [last] = await db.q<{ params: Record<string, unknown> }>(
    "SELECT params FROM jobs WHERE project_id = $1 AND action = 'db' ORDER BY created_at DESC LIMIT 1", [m.p.id]);
  assert.deepEqual(last.params, { op: "drop-template" });
});

test("automatic database creation never includes prod", { skip }, async () => {
  const d = await dbs();
  const m = await withEnvs("maintainer", []);
  await d.setAutoCreate(m.org, m.p, "m", ["preview", "prod", "staging", "nonsense"]);
  const p = await vars.projectIn(m.org, m.p.id);
  assert.equal(p.auto_create, "preview,staging");
  await assert.rejects(db.q("UPDATE projects SET auto_create = 'prod' WHERE id = $1", [m.p.id]));   // the database refuses too
});

// ── preview access ──────────────────────────────────────────────────────────────────────────────────────────────────
test("previews default to members; only admins change it, and the server is told", { skip }, async () => {
  const d = await dbs();
  const m = await withEnvs("maintainer", []);
  assert.equal(m.p.preview_access, "members");
  assert.equal(await code(d.setPreviewAccess(m.org, m.p, "m", "password")), 403);
  const a = await withEnvs("admin", []);
  assert.equal(await code(d.setPreviewAccess(a.org, a.p, "a", "everyone")), 403);
  assert.equal(await code(d.setPreviewAccess(a.org, a.p, "a", "password")), 403);   // the shared password is gone
  await assert.rejects(db.q("UPDATE projects SET preview_access = 'password' WHERE id = $1", [a.p.id]));   // the database refuses too
  await d.setPreviewAccess(a.org, a.p, "a", "members");
  const [j] = await db.q<{ params: Record<string, unknown> }>(
    "SELECT params FROM jobs WHERE project_id = $1 AND params->>'op' = 'settings' ORDER BY created_at DESC LIMIT 1", [a.p.id]);
  assert.deepEqual(j.params, { op: "settings", env: "settings", auto_create: ["preview"], preview_access: "members", auth_locked: false, public: {} });
});

test("passes are only issued for the hosts an environment really serves", { skip }, async () => {
  process.env.AUTH_SECRET = "s".repeat(44);
  const passes = await import("../lib/passes.ts");
  const a = await withEnvs("admin", []);
  await db.q(`INSERT INTO jobs (project_id, server_id, action, env, status, url, urls, finished_at)
              VALUES ($1, $2, 'deploy', 'pr-9', 'succeeded', 'https://shop-pr-9.apps.example.com', 'app=https://shop-pr-9.apps.example.com api=https://api-shop-pr-9.apps.example.com', now())`,
    [a.p.id, a.p.server_id]);
  assert.deepEqual((await passes.envHosts(a.p.id, "pr-9")).sort(), ["api-shop-pr-9.apps.example.com", "shop-pr-9.apps.example.com"]);
  await db.q("INSERT INTO jobs (project_id, server_id, action, env, status, finished_at) VALUES ($1, $2, 'destroy', 'pr-9', 'succeeded', now() + interval '1 second')",
    [a.p.id, a.p.server_id]);
  assert.deepEqual(await passes.envHosts(a.p.id, "pr-9"), []);              // removed preview: no more passes
});

// ── preview access layers ──────────────────────────────────────────────────────────────────────────────────────────
const acc = () => import("../lib/access.ts");

test("members: everyone, or owners/admins plus chosen groups; group membership ends with org membership", { skip }, async () => {
  const x = await acc();
  const a = await withEnvs("admin", []);
  const viewer = await user(`gv-${nextGh}`), outsider = await user(`go-${nextGh}`);
  await db.q("INSERT INTO memberships (org_id, user_id, role) VALUES ($1, $2, 'viewer')", [a.org.id, viewer]);
  assert.equal((await x.memberMayOpen(viewer, a.p.id)).ok, true);                   // default: everyone in the org
  assert.equal((await x.memberMayOpen(outsider, a.p.id)).why, "not-member");
  const qa = await x.createGroup(a.org, "a", "QA");
  await x.setPreviewMembers(a.org, a.p, "a", "groups", [qa]);
  assert.equal((await x.memberMayOpen(viewer, a.p.id)).why, "not-in-group");
  assert.equal((await x.memberMayOpen(a.member, a.p.id)).ok, true);                 // admins always
  await x.setGroupMember(a.org, "a", qa, viewer, true);
  assert.equal((await x.memberMayOpen(viewer, a.p.id)).ok, true);
  assert.equal(await code(x.setGroupMember(a.org, "a", qa, outsider, true)), 404);  // only org members join groups
  await db.q("DELETE FROM memberships WHERE org_id = $1 AND user_id = $2", [a.org.id, viewer]);
  assert.equal((await x.memberMayOpen(viewer, a.p.id)).ok, false);                  // left the org: group no longer counts
  const m = await withEnvs("maintainer", []);
  assert.equal(await code(x.createGroup(m.org, "m", "Nope")), 403);
  assert.equal(await code(x.setPreviewMembers(m.org, m.p, "m", "all", [])), 403);
  const other = await withEnvs("admin", []);
  assert.equal(await code(x.setPreviewMembers(other.org, other.p, "o", "groups", [qa])), 404);   // another org's group
});

test("guest links: expire, can be withdrawn, stop with a suspended org, never for prod", { skip }, async () => {
  const x = await acc();
  const a = await withEnvs("admin", ["pr-3"]);
  const link = await x.createGuestLink(a.org, a.p, a.member, "a", "Ama at Acme", [], 72);
  const token = link.split("/g/")[1];
  const g = await x.guestLink(token);
  assert.equal(g?.label, "Ama at Acme");
  assert.equal(await code(x.createGuestLink(a.org, a.p, a.member, "a", "x", ["prod"], 1)), 403);
  // several chosen previews: stored sorted and de-duplicated, checked one by one
  await x.createGuestLink(a.org, a.p, a.member, "a", "two previews", ["pr-7", "pr-3", "pr-7"], 24);
  const [two] = await db.q<{ env: string }>("SELECT env FROM guest_links WHERE label = 'two previews'");
  assert.equal(two.env, "pr-3,pr-7");
  assert.ok(x.covers(two.env, "pr-7") && x.covers(two.env, "pr-3") && !x.covers(two.env, "pr-70") && x.covers("", "pr-1"));
  assert.equal(await code(x.createGuestLink(a.org, a.p, a.member, "a", "x", ["pr-1", "prod"], 1)), 403);
  assert.equal(await code(x.createGuestLink(a.org, a.p, a.member, "a", "x", ["pr-1,pr-2"], 1)), 403);   // no smuggled lists
  assert.equal(await code(x.createGuestLink(a.org, a.p, a.member, "a", "x", [], 24 * 31)), 403);
  await db.q("UPDATE organizations SET suspended_at = now() WHERE id = $1", [a.org.id]);
  assert.equal(await x.guestLink(token), null);
  await db.q("UPDATE organizations SET suspended_at = NULL WHERE id = $1", [a.org.id]);
  const row = (await x.listGuestLinks(a.p.id)).find((l) => l.label === "Ama at Acme")!;
  await x.revokeGuestLink(a.org, a.p, "a", row.id);
  assert.equal(await x.guestLink(token), null);
  assert.equal(await x.guestLink("igl_not-a-real-token-at-all-xx"), null);
  const m = await withEnvs("maintainer", []);
  assert.equal(await code(x.createGuestLink(m.org, m.p, m.member, "m", "x", [], 1)), 403);
});

test("agent tokens: signed for one server and project, revocable, and refused after the project is deleted", { skip }, async () => {
  process.env.AUTH_SECRET = "s".repeat(44);
  const x = await acc();
  const { jwtVerify, createLocalJWKSet } = await import("jose");
  const passes = await import("../lib/passes.ts");
  const a = await withEnvs("admin", []);
  const t = await x.createAgentToken(a.org, a.p, a.member, "a", "e2e bot", [], 30);
  const { payload } = await jwtVerify(t, createLocalJWKSet(await passes.jwks()), { audience: `server:${a.p.server_id}` });
  assert.equal(payload.typ, "agent");
  assert.equal(payload.app, "shop");
  assert.equal(payload.sub, "token:e2e bot");
  assert.equal(await code(x.createAgentToken(a.org, a.p, a.member, "a", "x", [], 91)), 403);
  assert.deepEqual(await x.revokedFor(a.p.server_id), []);
  await x.revokeAgentToken(a.org, a.p, "a", payload.jti!);
  assert.deepEqual(await x.revokedFor(a.p.server_id), [payload.jti]);
  const t2 = await x.createAgentToken(a.org, a.p, a.member, "a", "other", [], 7);
  const jti2 = JSON.parse(Buffer.from(t2.split(".")[1], "base64url").toString()).jti;
  await db.q("DELETE FROM projects WHERE id = $1", [a.p.id]);
  assert.deepEqual((await x.revokedFor(a.p.server_id)).sort(), [payload.jti, jti2].sort());
});
