import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { currentUser, signIn } from "@/auth";
import { audit, q } from "@/lib/db";
import { covers, guestLink, memberMayOpen } from "@/lib/access";
import { envHosts, issuePass } from "@/lib/passes";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NAME = /^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/;
const HOST = /^[a-z0-9.-]{1,253}(:[0-9]{1,5})?$/;

/** A preview's gate sends people here. Signed-in members of the project's organization (any role) get a one-hour pass for
 *  exactly that host and are sent back; everyone else sees why not. Nothing about the preview is revealed to outsiders. */
export default async function PreviewAuth({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const server = sp.server ?? "", app = sp.app ?? "", env = sp.env ?? "", host = (sp.host ?? "").toLowerCase();
  const rd = sp.rd && sp.rd.startsWith("/") && !sp.rd.startsWith("//") && sp.rd.length < 2000 ? sp.rd : "/";
  if (!UUID.test(server) || !NAME.test(app) || !NAME.test(env) || !HOST.test(host)) return <Denied why="This link is broken." />;

  const [p] = await q<{ id: string; org_id: string; org: string; suspended: boolean }>(
    `SELECT p.id, p.org_id, o.name AS org, o.suspended_at IS NOT NULL AS suspended
       FROM projects p JOIN organizations o ON o.id = p.org_id WHERE p.server_id = $1 AND p.app = $2`, [server, app]);
  if (!p || p.suspended || !(await envHosts(p.id, env)).includes(host)) return <Denied why="This preview doesn't exist (any more)." />;
  const back = async (login: string, kind: string, maxExp?: Date) => {
    const pass = await issuePass({ serverId: server, host, app, env, login, maxExp });
    await audit(kind === "guest" ? login : `user:${login}`, "preview:open", `${app}/${env} ${host}`, p.org_id);
    redirect(`https://${host}/_infra/auth?${new URLSearchParams({ pass, rd })}`);
  };

  // 1. a signed-in member allowed by the project's rule
  const u = await currentUser();
  const member = u ? await memberMayOpen(u.id, p.id) : null;
  if (u && member?.ok) await back(u.login, "user");

  // 2. a guest with a share link for this project (and this preview, when the link names one)
  const token = (await cookies()).get(`ig_${p.id.replace(/-/g, "")}`)?.value;
  const g = token ? await guestLink(token) : null;
  if (g && g.project_id === p.id && covers(g.env, env) && env.startsWith("pr-")) await back(`guest:${g.label}`, "guest", new Date(g.expires_at));

  const here = `/preview-auth?${new URLSearchParams({ server, app, env, host, rd })}`;
  if (!u) return (
    <div className="gate-card">
      <h1>Sign in to see this preview</h1>
      <p className="lead">It belongs to <b>{app}</b>. Previews open for the team that owns them, signed in with GitHub.
        If someone sent you a share link, open that link instead.</p>
      <form action={async () => { "use server"; await signIn("github", { redirectTo: here }); }}>
        <button className="gh-plain">Sign in with GitHub</button></form>
    </div>);
  return <Denied why={member?.why === "not-in-group"
    ? `You (${u.login}) are in ${p.org}, but this project's previews are limited to certain groups. Ask an admin to add you to one.`
    : `You (${u.login}) aren't a member of the team that owns this preview. Ask one of its admins to add your GitHub username, or for a share link.`} />;
}

function Denied({ why }: { why: string }) {
  return (<div className="gate-card"><h1>No access</h1><p className="lead">{why}</p><p><a href="/dashboard">Go to your dashboard</a></p></div>);
}
