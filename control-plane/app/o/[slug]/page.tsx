import { currentUser } from "@/auth";
import { q } from "@/lib/db";
import { CAN, atLeast, orgFor } from "@/lib/orgs";
import { removeProject } from "./actions";
import { AddProject, AddServer, Reenroll } from "./forms";

export const dynamic = "force-dynamic";

const ago = (d: Date | null) => {
  if (!d) return "never";
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : new Date(d).toISOString().slice(0, 16).replace("T", " ");
};

export default async function Overview({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);            // the layout already returned 404 for non-members
  const canServers = atLeast(org.role, CAN.manageServers), canProjects = atLeast(org.role, CAN.manageProjects);
  const servers = await q<{ id: string; name: string; last_seen_at: Date | null; agent_version: string | null; enrolled: boolean }>(
    "SELECT id, name, last_seen_at, agent_version, agent_key_hash IS NOT NULL AS enrolled FROM servers WHERE org_id = $1 ORDER BY name", [org.id]);
  const projects = await q<{ id: string; app: string; repo: string; server: string; prod_branch: string }>(
    `SELECT p.id, p.app, p.repo, s.name AS server, p.prod_branch FROM projects p JOIN servers s ON s.id = p.server_id
      WHERE p.org_id = $1 ORDER BY p.app`, [org.id]);
  const jobs = await q<{ id: string; app: string; action: string; env: string; tag: string; status: string; url: string; created_at: Date }>(
    `SELECT j.id, p.app, j.action, j.env, j.tag, j.status, j.url, j.created_at FROM jobs j JOIN projects p ON p.id = j.project_id
      WHERE p.org_id = $1 ORDER BY j.created_at DESC LIMIT 25`, [org.id]);

  return (
    <>
      <h1>{org.name}</h1>
      <p className="lead">{org.personal ? "Your personal organization. Create a team organization to work with others." : `You are ${org.role} here.`}</p>

      <h2>Servers</h2>
      <section>
        {servers.length > 0 ? (
          <table><thead><tr><th>Name</th><th>Agent</th><th>Last seen</th><th></th></tr></thead><tbody>
            {servers.map((s) => (
              <tr key={s.id}><td>{s.name}</td><td>{s.enrolled ? s.agent_version ?? "enrolled" : <span className="muted">waiting for install</span>}</td>
                <td>{ago(s.last_seen_at)}</td><td>{canServers && <Reenroll org={org.slug} server={s.id} />}</td></tr>))}
          </tbody></table>) : <p className="muted">No servers yet.</p>}
        {canServers ? <AddServer org={org.slug} /> : <p className="muted">Admins add servers.</p>}
      </section>

      <h2>Projects</h2>
      <section>
        {projects.length > 0 ? (
          <table><thead><tr><th>App</th><th>Repo</th><th>Server</th><th>Prod branch</th><th>Project id</th><th></th></tr></thead><tbody>
            {projects.map((p) => (
              <tr key={p.id}><td>{p.app}</td><td>{p.repo}</td><td>{p.server}</td><td>{p.prod_branch}</td><td><code>{p.id}</code></td>
                <td>{canProjects && <form action={removeProject}><input type="hidden" name="org" value={org.slug} />
                  <input type="hidden" name="project" value={p.id} /><button className="quiet">Remove</button></form>}</td></tr>))}
          </tbody></table>) : <p className="muted">No projects yet.</p>}
        {canProjects ? <AddProject org={org.slug} servers={servers} /> : <p className="muted">Maintainers add projects.</p>}
      </section>

      <h2>Recent deploys</h2>
      <section>
        {jobs.length === 0 ? <p className="muted">Nothing yet. Open a pull request in a connected repo.</p> : (
          <table><thead><tr><th>When</th><th>App</th><th>Environment</th><th>Action</th><th>Tag</th><th>Status</th></tr></thead><tbody>
            {jobs.map((j) => (
              <tr key={j.id}><td>{ago(j.created_at)}</td><td>{j.app}</td><td>{j.url ? <a href={j.url}>{j.env}</a> : j.env}</td><td>{j.action}</td>
                <td><code>{j.tag.slice(0, 14)}</code></td><td className={`status-${j.status}`}>{j.status}</td></tr>))}
          </tbody></table>)}
      </section>
    </>
  );
}
