"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/auth";
import { audit, q } from "@/lib/db";
import { CAN, Denied, addMemberByLogin, atLeast, createInvite, orgFor, removeMember, setRole, type Role } from "@/lib/orgs";
import { deleteVar, liveEnvs, projectIn, setMany, setPlain, setRegistry, setSecret, type ManyItem } from "@/lib/vars";
import { createAgentToken, createGroup, createGuestLink, deleteGroup, revokeAgentToken, revokeGuestLink, setGroupMember,
  setPreviewMembers } from "@/lib/access";
import { dbAction, rebuildPreviewData, setAutoCreate, setPreviewData, type PreviewSource, setPreviewAuthLocked, setPreviewPublic } from "@/lib/databases";
import { NAME, REPO, checkTracking } from "@/lib/rules";
import { requestLogs } from "@/lib/logs";
import { approveRepoSql } from "@/lib/repo-sql";
import { newToken, sha256 } from "@/lib/secrets";

export type Result = { ok?: boolean; error?: string; command?: string; projectId?: string; link?: string; message?: string; token?: string } | null;

async function me() {
  const u = await currentUser();
  if (!u) throw new Error("signed out");
  return u;
}
/** Turns a refusal into a message for the form instead of an error page. */
async function guarded(fn: () => Promise<Result>): Promise<Result> {
  try { return await fn(); } catch (e) { if (e instanceof Denied) return { error: e.message }; throw e; }
}
const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

function enrollCommand(token: string) {
  const url = process.env.PUBLIC_URL ?? "https://YOUR-CONTROL-PLANE";
  return `docker run -d --name infra-agent --restart unless-stopped \\
  -e INFRA_CONTROL_PLANE=${url} -e INFRA_ENROLL_TOKEN=${token} \\
  -v /var/run/docker.sock:/var/run/docker.sock \\
  -v /etc/infra:/etc/infra -v /srv/deployments:/srv/deployments \\
  -v /var/lib/infra:/var/lib/infra -v /var/log/infra:/var/log/infra \\
  ghcr.io/asheryram/infra-agent:1`;
}
async function issueToken(serverId: string) {
  const token = newToken("ie");
  await q("INSERT INTO enroll_tokens (token_hash, server_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')", [sha256(token), serverId]);
  return token;
}

export async function addServer(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const o = await orgFor(u.id, field(f, "org"), CAN.manageServers);
    const name = field(f, "name");
    if (!NAME.test(name)) return { error: "name: lowercase letters, digits and dashes" };
    const rows = await q<{ id: string }>("INSERT INTO servers (org_id, created_by, name) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id", [o.id, u.id, name]);
    if (!rows[0]) return { error: `this organization already has a server called ${name}` };
    const token = await issueToken(rows[0].id);
    await audit(`user:${u.login}`, "server:add", name, o.id);
    revalidatePath(`/o/${o.slug}`);
    return { ok: true, command: enrollCommand(token) };
  });
}

/** A new one-time token for an existing server (e.g. reinstalled). The old agent key stops working on enrollment. */
export async function reenrollServer(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const o = await orgFor(u.id, field(f, "org"), CAN.manageServers);
    const [s] = await q<{ id: string; name: string }>("SELECT id, name FROM servers WHERE id = $1 AND org_id = $2", [field(f, "server"), o.id]);
    if (!s) return { error: "no such server" };
    const token = await issueToken(s.id);
    await audit(`user:${u.login}`, "server:reenroll", s.name, o.id);
    return { ok: true, command: enrollCommand(token) };
  });
}

export async function addProject(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const o = await orgFor(u.id, field(f, "org"), CAN.manageProjects);
    const app = field(f, "app"), repo = field(f, "repo");
    const t = tracking(f);
    if (!NAME.test(app)) return { error: "app: the name in infra.yml (lowercase letters, digits, dashes)" };
    if (!REPO.test(repo)) return { error: "repo: owner/name" };
    const bad = checkTracking(t);
    if (bad) return { error: bad };
    if (!t.prod_branch && !t.staging_branch && !t.develop_branch && !t.previews) return { error: "track at least one branch or turn previews on" };
    const [s] = await q<{ id: string }>("SELECT id FROM servers WHERE id = $1 AND org_id = $2", [field(f, "server"), o.id]);
    if (!s) return { error: "choose one of this organization's servers" };
    const rows = await q<{ id: string }>(
      `INSERT INTO projects (org_id, created_by, server_id, app, repo, prod_branch, staging_branch, develop_branch, previews)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING RETURNING id`,
      [o.id, u.id, s.id, app, repo, t.prod_branch, t.staging_branch, t.develop_branch, t.previews]);
    if (!rows[0]) return { error: `that server already has an app called ${app}` };
    await audit(`user:${u.login}`, "project:add", `${app} ${repo}`, o.id);
    revalidatePath(`/o/${o.slug}`);
    return { ok: true, projectId: rows[0].id };
  });
}

/** The "what deploys" fields of a form: a branch per environment ('' = off) and previews on/off. */
function tracking(f: FormData) {
  const b = (env: string) => (f.get(`${env}_on`) === "on" ? field(f, `${env}_branch`).trim() || (env === "prod" ? "main" : env) : "");
  return { prod_branch: b("prod"), staging_branch: b("staging"), develop_branch: b("develop"), previews: f.get("previews") === "on" };
}

/** Change which branches a project deploys, and whether pull requests get previews. Admins: it decides what reaches production. */
export async function saveTracking(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    if (!atLeast(o.role, "admin")) return { error: "changing what deploys needs the admin role" };
    const t = tracking(f);
    const bad = checkTracking(t);
    if (bad) return { error: bad };
    if (!t.prod_branch && !t.staging_branch && !t.develop_branch && !t.previews) return { error: "track at least one branch or turn previews on" };
    await q("UPDATE projects SET prod_branch = $2, staging_branch = $3, develop_branch = $4, previews = $5 WHERE id = $1",
      [p.id, t.prod_branch, t.staging_branch, t.develop_branch, t.previews]);
    await audit(`user:${u.login}`, "project:tracking",
      `${p.app} prod=${t.prod_branch || "off"} staging=${t.staging_branch || "off"} develop=${t.develop_branch || "off"} previews=${t.previews ? "on" : "off"}`, o.id);
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, message: "Saved. The next push or pull request follows these settings; running environments stay until you remove them." };
  });
}

export async function removeProject(f: FormData) {
  const u = await me();
  const o = await orgFor(u.id, field(f, "org"), CAN.manageProjects);
  const rows = await q<{ app: string }>("DELETE FROM projects WHERE id = $1 AND org_id = $2 RETURNING app", [field(f, "project"), o.id]);
  if (rows[0]) await audit(`user:${u.login}`, "project:remove", rows[0].app, o.id);
  revalidatePath(`/o/${o.slug}`);
  redirect(`/o/${o.slug}`);
}

export async function invite(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const slug = field(f, "org"), role = field(f, "role") as Role;
    const token = await createInvite(u.id, slug, role);
    const o = await orgFor(u.id, slug);
    await audit(`user:${u.login}`, "member:invite", role, o.id);
    return { ok: true, link: `${process.env.PUBLIC_URL ?? ""}/invite/${token}` };
  });
}

export async function addByLogin(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const slug = field(f, "org"), role = field(f, "role") as Role;
    const { org, user } = await addMemberByLogin(u.id, slug, field(f, "login"), role);
    await audit(`user:${u.login}`, "member:add", `${user.login} as ${role}`, org.id);
    revalidatePath(`/o/${slug}/members`);
    return { ok: true, message: `${user.login} added as ${role}.` };
  });
}

export async function changeRole(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const slug = field(f, "org");
    await setRole(u.id, slug, field(f, "user"), field(f, "role") as Role);
    const o = await orgFor(u.id, slug);
    await audit(`user:${u.login}`, "member:role", `${field(f, "user")} → ${field(f, "role")}`, o.id);
    revalidatePath(`/o/${slug}/members`);
    return { ok: true };
  });
}

export async function remove(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  let left = false;
  const r = await guarded(async () => {
    const slug = field(f, "org"), target = field(f, "user");
    const o = await orgFor(u.id, slug);
    await removeMember(u.id, slug, target);
    await audit(`user:${u.login}`, String(target) === String(u.id) ? "member:leave" : "member:remove", target, o.id);
    left = String(target) === String(u.id);
    revalidatePath(`/o/${slug}/members`);
    return { ok: true };
  });
  if (left) redirect("/dashboard");
  return r;
}

// ── project: variables, secrets, environments ───────────────────────────────────────────────────────────────────
// Secrets arrive sealed by the browser (lib/client/seal.ts): this code never sees a secret value.

async function projectFor(u: { id: string }, f: FormData) {
  const o = await orgFor(u.id, field(f, "org"));
  return { o, p: await projectIn(o, field(f, "project")) };
}

export async function saveVariable(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    const service = field(f, "service"), scope = field(f, "env") + (service ? `.${service}` : "");
    const name = field(f, "name");
    if (field(f, "secret") === "1") await setSecret(o, p, u.id, u.login, scope, name, field(f, "sealed"), field(f, "key_id"));
    else await setPlain(o, p, u.id, u.login, scope, name, String(f.get("value") ?? ""));
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, message: `${name} saved for ${scope}. It reaches the server in a few seconds; redeploy to apply it.` };
  });
}

/** Several variables pasted at once (one scope); secrets arrive sealed by the browser, like one at a time. */
export async function saveVariables(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    let items: ManyItem[];
    try { items = JSON.parse(field(f, "items")); } catch { return { error: "couldn't read the pasted variables" }; }
    if (!Array.isArray(items)) return { error: "couldn't read the pasted variables" };
    items = items.map((i) => ({ name: String(i?.name ?? ""), secret: i?.secret === true, value: i?.value === undefined ? undefined : String(i.value),
      sealed: i?.sealed === undefined ? undefined : String(i.sealed), keyId: i?.keyId === undefined ? undefined : String(i.keyId) }));
    const scope = field(f, "env");
    await setMany(o, p, u.id, u.login, scope, items);
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, message: `${items.length} variable${items.length === 1 ? "" : "s"} saved for ${scope}. They reach the server in a few seconds; redeploy to apply them.` };
  });
}

/** Ask the server for an environment's latest app output (the page then shows it when it arrives). */
export async function askLogs(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    await requestLogs(o, p, u.login, field(f, "env"), field(f, "service"), Number(field(f, "lines") || 300));
    revalidatePath(`/o/${o.slug}/projects/${p.id}/logs`);
    return { ok: true };
  });
}

export async function removeVariable(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    await deleteVar(o, p, u.login, field(f, "scope"), field(f, "name"));
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true };
  });
}

/** Re-apply an environment with the current variables (same image). Operators may; prod needs maintainer. */
export async function redeployEnv(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    const env = field(f, "env");
    if (!NAME.test(env)) return { error: "bad environment" };
    if (!atLeast(o.role, env === "prod" ? "maintainer" : CAN.redeploy))
      throw new Denied(403, env === "prod" ? "redeploying prod needs the maintainer role" : "redeploying needs the operator role");
    const live = await liveEnvs(p.id);
    if (!live.some((e) => e.env === env)) return { error: `${env} isn't running` };
    const [j] = await q<{ id: string }>(
      `INSERT INTO jobs (project_id, server_id, action, env, requested_by) VALUES ($1, $2, 'redeploy', $3, $4) RETURNING id`,
      [p.id, p.server_id, env, `user:${u.login}`]);
    await audit(`user:${u.login}`, "env:redeploy", `${p.app}/${env} job=${j.id}`, o.id);
    redirect(`/o/${o.slug}/jobs/${j.id}`);
  });
}

export async function destroyPreview(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    const env = field(f, "env");
    if (!/^pr-[0-9]{1,7}$/.test(env)) return { error: "only previews can be removed here" };
    if (!atLeast(o.role, CAN.manageProjects)) throw new Denied(403, "removing a preview needs the maintainer role");
    const [j] = await q<{ id: string }>(
      `INSERT INTO jobs (project_id, server_id, action, env, requested_by) VALUES ($1, $2, 'destroy', $3, $4) RETURNING id`,
      [p.id, p.server_id, env, `user:${u.login}`]);
    await audit(`user:${u.login}`, "env:destroy", `${p.app}/${env} job=${j.id}`, o.id);
    redirect(`/o/${o.slug}/jobs/${j.id}`);
  });
}

// ── databases ───────────────────────────────────────────────────────────────────────────────────────────────────────

export async function databaseAction(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  let jobId = "", slug = "";
  const r = await guarded(async () => {
    const { o, p } = await projectFor(u, f);
    const op = field(f, "op") as "info" | "create" | "wipe" | "seed" | "reset", env = field(f, "env");
    if ((op === "wipe" || op === "reset") && field(f, "confirm") !== env) return { error: `type ${env} to confirm` };
    jobId = await dbAction(o, p, u.login, op, env, { db: field(f, "db"), from: field(f, "from") });
    slug = o.slug;
    return { ok: true };
  });
  if (jobId) redirect(`/o/${slug}/jobs/${jobId}`);
  return r;
}

export async function savePreviewData(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  let jobId = "", slug = "";
  const r = await guarded(async () => {
    const { o, p } = await projectFor(u, f);
    jobId = await setPreviewData(o, p, u.id, u.login, {
      db: field(f, "db"), source: field(f, "source") as PreviewSource, from: field(f, "from"),
      sealed: field(f, "sealed"), keyId: field(f, "key_id"), uploadUrl: field(f, "upload_url"), uploadId: field(f, "upload_id"),
      scrub: String(f.get("scrub") ?? ""), check: String(f.get("check") ?? ""), noScrub: field(f, "no_scrub") === "1",
    });
    slug = o.slug;
    return { ok: true };
  });
  if (jobId) redirect(`/o/${slug}/jobs/${jobId}`);
  return r;
}

/** An admin approves the cleaning SQL the repo's production branch sent (the exact version they read: `hash`). */
export async function approveCleaningSql(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    await approveRepoSql(o, p.id, u.id, u.login, field(f, "db"), field(f, "hash"));
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, message: "Approved. The next preview data build uses it: build again now to apply it to new previews." };
  });
}

export async function rebuildPreview(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  let jobId = "", slug = "";
  const r = await guarded(async () => {
    const { o, p } = await projectFor(u, f);
    jobId = await rebuildPreviewData(o, p, u.login, field(f, "db"));
    slug = o.slug;
    return { ok: true };
  });
  if (jobId) redirect(`/o/${slug}/jobs/${jobId}`);
  return r;
}

export async function saveAutoCreate(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    await setAutoCreate(o, p, u.login, f.getAll("auto").map(String));
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, message: "Saved. The server applies it from the next deploy." };
  });
}

/** The previews ticked in a form: every one ("all" ticked, or none ticked) is stored as an empty list. */
function chosenEnvs(f: FormData) {
  return f.get("all_envs") === "on" ? [] : f.getAll("env").map(String);
}

export async function savePreviewAccess(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    const mode = field(f, "access");                     // all | groups
    await setPreviewMembers(o, p, u.login, mode, f.getAll("group").map(String));
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, message: "Saved. People get or lose access at their next sign-in (within an hour)." };
  });
}

/** Previews always need sign-in, whatever infra.yml says (admins). */
export async function savePreviewLock(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    const locked = f.get("locked") === "on";
    await setPreviewAuthLocked(o, p, u.login, locked);
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, message: locked ? "Saved. Each preview keeps sign-in on from its next deploy, whatever its infra.yml says."
      : "Saved. Previews follow their infra.yml again from their next deploy." };
  });
}

/** One preview open to anyone until a time, or closed again (admins). */
export async function savePreviewPublic(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    const env = field(f, "env"), hours = Number(field(f, "hours") || 0);
    await setPreviewPublic(o, p, u.login, env, hours);
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, message: hours ? `${env} is open to anyone with its address for ${hours < 24 ? `${hours} hour` : `${hours / 24} day${hours > 24 ? "s" : ""}`}, then closes by itself.`
      : `${env} needs sign-in again.` };
  });
}

// ── groups, guest links, agent tokens ───────────────────────────────────────────────────────────────────────────────

export async function groupAction(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const o = await orgFor(u.id, field(f, "org"));
    const op = field(f, "op");
    if (op === "create") await createGroup(o, u.login, field(f, "name"));
    else if (op === "delete") await deleteGroup(o, u.login, field(f, "group"));
    else if (op === "add") {
      const users = [...new Set(f.getAll("user").map(String))].slice(0, 100);
      if (users.length === 0) return { error: "Tick at least one person." };
      for (const id of users) await setGroupMember(o, u.login, field(f, "group"), id, true);
    } else if (op === "remove") await setGroupMember(o, u.login, field(f, "group"), field(f, "user"), false);
    else return { error: "unknown action" };
    revalidatePath(`/o/${o.slug}/groups`);
    return { ok: true };
  });
}

export async function guestAction(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    if (field(f, "op") === "revoke") {
      await revokeGuestLink(o, p, u.login, field(f, "id"));
      revalidatePath(`/o/${o.slug}/projects/${p.id}`);
      return { ok: true, message: "Withdrawn. Anyone using it loses access within an hour." };
    }
    const link = await createGuestLink(o, p, u.id, u.login, field(f, "label"), chosenEnvs(f), Number(field(f, "hours")));
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, link };
  });
}

export async function tokenAction(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    if (field(f, "op") === "revoke") {
      await revokeAgentToken(o, p, u.login, field(f, "jti"));
      revalidatePath(`/o/${o.slug}/projects/${p.id}`);
      return { ok: true, message: "Revoked. The server refuses it within a minute." };
    }
    const token = await createAgentToken(o, p, u.id, u.login, field(f, "name"), chosenEnvs(f), Number(field(f, "days")));
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, token };
  });
}

/** Save or remove the private registry login (the token arrives sealed by the browser to the server's key). */
export async function saveRegistry(_: Result, f: FormData): Promise<Result> {
  const u = await me();
  return guarded(async () => {
    const { o, p } = await projectFor(u, f);
    const remove = field(f, "op") === "remove";
    await setRegistry(o, p, u.login, remove ? { host: "", user: "", sealed: "", keyId: "" }
      : { host: field(f, "host"), user: field(f, "user"), sealed: field(f, "sealed"), keyId: field(f, "key_id") });
    revalidatePath(`/o/${o.slug}/projects/${p.id}`);
    return { ok: true, message: remove ? "Removed. The server forgets the login within a few seconds."
      : "Saved. It reaches the server in a few seconds and is used from the next deploy." };
  });
}
