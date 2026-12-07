import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/auth";
import { q } from "@/lib/db";
import { getOrg, orgAudit } from "@/lib/admin";
import { Denied, members } from "@/lib/orgs";
import { AddMember, RemoveMember, Rename, RoleSelect, Suspend } from "../../forms";

export const dynamic = "force-dynamic";

const when = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 16).replace("T", " ") : "never");

export default async function AdminOrg({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = (await currentUser())!;
  let org;
  try { org = await getOrg(id); } catch (e) { if (e instanceof Denied) notFound(); throw e; }
  const people = await members(org.id);
  const servers = await q<{ name: string; last_seen_at: Date | null; agent_version: string | null }>(
    "SELECT name, last_seen_at, agent_version FROM servers WHERE org_id = $1 ORDER BY name", [org.id]);
  const projects = await q<{ app: string; repo: string; server: string }>(
    "SELECT p.app, p.repo, s.name AS server FROM projects p JOIN servers s ON s.id = p.server_id WHERE p.org_id = $1 ORDER BY p.app", [org.id]);
  const log = await orgAudit(org.id, 30);
  const mine = people.some((p) => String(p.user_id) === String(me.id));

  return (
    <>
      <p><Link href="/admin">← All organizations</Link></p>
      <h1>{org.name} {org.suspended_at && <span className="pill bad">suspended</span>}</h1>
      <p className="lead">Created {when(org.created_at)}. {mine
        ? <Link href={`/o/${org.slug}`}>Open its dashboard</Link>
        : "You're not a member: add yourself below if you need to work inside it."}</p>

      <h2>Members</h2>
      <section>
        <table className="cards"><thead><tr><th>Person</th><th>Role</th><th>Signed in</th><th></th></tr></thead><tbody>
          {people.map((p) => (
            <tr key={p.user_id}>
              <td data-label="Person"><b>{p.login}</b>{p.name ? <span className="muted"> · {p.name}</span> : null}</td>
              <td data-label="Role"><RoleSelect org={org.id} user={p.user_id} role={p.role} /></td>
              <td data-label="Signed in">{p.signed_in ? "yes" : <span className="muted">not yet</span>}</td>
              <td data-label=""><RemoveMember org={org.id} user={p.user_id} login={p.login} /></td>
            </tr>))}
        </tbody></table>
        <h3>Add someone</h3>
        <AddMember org={org.id} />
      </section>

      <h2>Servers and projects</h2>
      <section>
        {servers.length === 0 ? <p className="muted">No servers. The organization&apos;s admins add them.</p> : (
          <table className="cards"><thead><tr><th>Server</th><th>Agent</th><th>Last seen</th></tr></thead><tbody>
            {servers.map((s) => <tr key={s.name}><td data-label="Server">{s.name}</td><td data-label="Agent">{s.agent_version ?? "not installed"}</td>
              <td data-label="Last seen">{when(s.last_seen_at)}</td></tr>)}
          </tbody></table>)}
        {projects.length > 0 && (
          <table className="cards"><thead><tr><th>App</th><th>Repo</th><th>Server</th></tr></thead><tbody>
            {projects.map((p) => <tr key={p.app + p.server}><td data-label="App">{p.app}</td><td data-label="Repo">{p.repo}</td><td data-label="Server">{p.server}</td></tr>)}
          </tbody></table>)}
      </section>

      <h2>Settings</h2>
      <section>
        <Rename org={org.id} name={org.name} />
        <h3>{org.suspended_at ? "Suspended" : "Suspend"}</h3>
        <Suspend org={org.id} name={org.name} suspended={!!org.suspended_at} />
      </section>

      <h2>Audit log</h2>
      <section>
        <p className="hint">Members can see this too, including everything a platform admin did here.</p>
        {log.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <table className="cards"><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>
            {log.map((l, i) => <tr key={i}><td data-label="When">{when(l.at)}</td><td data-label="Who">{l.actor}</td>
              <td data-label="What">{l.action} <span className="muted">{l.detail}</span></td></tr>)}
          </tbody></table>)}
      </section>
    </>
  );
}
