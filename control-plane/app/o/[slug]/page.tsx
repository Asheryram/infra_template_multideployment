import Link from "next/link";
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
      <p className="lead">You are {org.role} here. Open a project to manage its variables, secrets and environments.</p>

      <h2>Servers</h2>
      <section>
        {servers.length > 0 ? (
          <table className="cards"><thead><tr><th>Name</th><th>Agent</th><th>Last seen</th><th></th></tr></thead><tbody>
            {servers.map((s) => (
              <tr key={s.id}><td data-label="Name"><b>{s.name}</b></td><td data-label="Agent">{s.enrolled ? s.agent_version ?? "enrolled" : <span className="muted">waiting for install</span>}</td>
                <td data-label="Last seen">{ago(s.last_seen_at)}</td><td data-label="">{canServers && <Reenroll org={org.slug} server={s.id} />}</td></tr>))}
          </tbody></table>) : <p className="muted">No servers yet.</p>}
        {canServers ? <AddServer org={org.slug} /> : <p className="muted">Admins add servers.</p>}
      </section>

      <h2>Projects</h2>
      <section>
        {projects.length > 0 ? (
          <table className="cards"><thead><tr><th>App</th><th>Repo</th><th>Server</th><th>Prod branch</th><th>Project id</th><th></th></tr></thead><tbody>
            {projects.map((p) => (
              <tr key={p.id}><td data-label="App"><Link href={`/o/${org.slug}/projects/${p.id}`}><b>{p.app}</b></Link></td><td data-label="Repo">{p.repo}</td><td data-label="Server">{p.server}</td><td data-label="Prod branch">{p.prod_branch}</td><td data-label="Project id"><code className="wrap">{p.id}</code></td>
                <td data-label="">{canProjects && <form action={removeProject}><input type="hidden" name="org" value={org.slug} />
                  <input type="hidden" name="project" value={p.id} /><button className="quiet">Remove</button></form>}</td></tr>))}
          </tbody></table>) : <p className="muted">No projects yet.</p>}
        {canProjects ? <AddProject org={org.slug} servers={servers} /> : <p className="muted">Maintainers add projects.</p>}
      </section>

      <h2>Recent deploys</h2>
      <section>
        {jobs.length === 0 ? <p className="muted">Nothing yet. Open a pull request in a connected repo.</p> : (
          <table className="cards"><thead><tr><th>When</th><th>App</th><th>Environment</th><th>Action</th><th>Tag</th><th>Status</th></tr></thead><tbody>
            {jobs.map((j) => (
              <tr key={j.id}><td data-label="When"><Link href={`/o/${org.slug}/jobs/${j.id}`}>{ago(j.created_at)}</Link></td><td data-label="App">{j.app}</td><td data-label="Environment">{j.action === "sync-vars" ? "variables" : j.url ? <a href={j.url}>{j.env}</a> : j.env}</td><td data-label="Action">{j.action === "sync-vars" ? "sync" : j.action}</td>
                <td data-label="Tag"><code>{j.tag.slice(0, 14)}</code></td><td data-label="Status" className={`status-${j.status}`}>{j.status}</td></tr>))}
          </tbody></table>)}
      </section>
    </>
  );
}
