"use server";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/auth";
import { audit, q } from "@/lib/db";
import { NAME, REPO } from "@/lib/rules";
import { newToken, sha256 } from "@/lib/secrets";

export type Result = { ok?: boolean; error?: string; token?: string; command?: string; projectId?: string } | null;

async function me() {
  const u = await currentUser();
  if (!u) throw new Error("signed out");
  return u;
}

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

export async function addServer(_: Result, form: FormData): Promise<Result> {
  const u = await me();
  const name = String(form.get("name") ?? "").trim();
  if (!NAME.test(name)) return { error: "name: lowercase letters, digits and dashes" };
  const rows = await q<{ id: string }>("INSERT INTO servers (owner_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id", [u.id, name]);
  if (!rows[0]) return { error: `you already have a server called ${name}` };
  const token = await issueToken(rows[0].id);
  await audit(`user:${u.login}`, "server:add", name);
  revalidatePath("/dashboard");
  return { ok: true, token, command: enrollCommand(token) };
}

/** A new one-time token for an existing server (e.g. reinstalled). The old agent key stops working on enrollment. */
export async function reenrollServer(_: Result, form: FormData): Promise<Result> {
  const u = await me();
  const [s] = await q<{ id: string; name: string }>("SELECT id, name FROM servers WHERE id = $1 AND owner_id = $2", [String(form.get("server")), u.id]);
  if (!s) return { error: "no such server" };
  const token = await issueToken(s.id);
  await audit(`user:${u.login}`, "server:reenroll", s.name);
  return { ok: true, token, command: enrollCommand(token) };
}

export async function addProject(_: Result, form: FormData): Promise<Result> {
  const u = await me();
  const app = String(form.get("app") ?? "").trim();
  const repo = String(form.get("repo") ?? "").trim();
  const server = String(form.get("server") ?? "");
  const prodBranch = String(form.get("prod_branch") ?? "main").trim() || "main";
  if (!NAME.test(app)) return { error: "app: the name in infra.yml (lowercase letters, digits, dashes)" };
  if (!REPO.test(repo)) return { error: "repo: owner/name" };
  if (!/^[A-Za-z0-9._/-]{1,200}$/.test(prodBranch)) return { error: "bad production branch" };
  const [s] = await q<{ id: string }>("SELECT id FROM servers WHERE id = $1 AND owner_id = $2", [server, u.id]);
  if (!s) return { error: "choose one of your servers" };
  const rows = await q<{ id: string }>(
    "INSERT INTO projects (owner_id, server_id, app, repo, prod_branch) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id",
    [u.id, s.id, app, repo, prodBranch]);
  if (!rows[0]) return { error: `that server already has an app called ${app}` };
  await audit(`user:${u.login}`, "project:add", `${app} ${repo}`);
  revalidatePath("/dashboard");
  return { ok: true, projectId: rows[0].id };
}

export async function removeProject(form: FormData) {
  const u = await me();
  const rows = await q<{ app: string }>("DELETE FROM projects WHERE id = $1 AND owner_id = $2 RETURNING app", [String(form.get("project")), u.id]);
  if (rows[0]) await audit(`user:${u.login}`, "project:remove", rows[0].app);
  revalidatePath("/dashboard");
}
