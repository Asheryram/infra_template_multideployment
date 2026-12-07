import { cookies } from "next/headers";
import { covers, guestLink } from "@/lib/access";
import { liveEnvs } from "@/lib/vars";
import { q } from "@/lib/db";
import { OpenLink } from "../ui";

export const dynamic = "force-dynamic";

/** Where a guest lands from a share link that covers every preview of a project. */
export default async function Guest({ searchParams }: { searchParams: Promise<{ project?: string; expired?: string }> }) {
  const sp = await searchParams;
  const project = /^[0-9a-f-]{36}$/.test(sp.project ?? "") ? sp.project! : "";
  const token = project ? (await cookies()).get(`ig_${project.replace(/-/g, "")}`)?.value ?? "" : "";
  const g = token ? await guestLink(token) : null;
  if (sp.expired || !g || g.project_id !== project) return (
    <div className="gate-card"><h1>This link has expired</h1>
      <p className="lead">Share links stop working when they expire or are withdrawn. Ask the person who sent it for a new one.</p></div>);
  const [p] = await q<{ app: string }>("SELECT app FROM projects WHERE id = $1", [project]);
  const envs = (await liveEnvs(project)).filter((e) => e.env.startsWith("pr-") && e.url && covers(g.env, e.env));
  return (
    <div className="gate-card">
      <h1>Previews of {p.app}</h1>
      <p className="lead">Shared with <b>{g.label}</b> until {new Date(g.expires_at).toISOString().slice(0, 16).replace("T", " ")} UTC.</p>
      {envs.length === 0 ? <p className="muted">No previews are running right now.</p> : (
        <ul className="plain">{envs.map((e) => <li key={e.env}>{e.env}: <OpenLink url={e.url!} /></li>)}</ul>)}
    </div>);
}
