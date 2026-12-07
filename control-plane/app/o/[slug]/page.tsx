import Link from "next/link";
import { currentUser } from "@/auth";
import { q } from "@/lib/db";
import { CAN, atLeast, orgFor } from "@/lib/orgs";
import { AddProject, AddServer, Reenroll } from "./forms";
import { AddPanel, Badge, Card, List, Row, StatusBadge, ago, what, who } from "../../ui";
import { bytes, pct, type Metrics } from "@/lib/metrics";

/** "CPU 12% · memory 41% · disk 63% (31 GB free)", from the latest readings, when they're recent. */
function vitals(s: { metrics: Metrics | null; metrics_at: Date | null }) {
  const h = s.metrics?.host;
  if (!h || !s.metrics_at || Date.now() - new Date(s.metrics_at).getTime() > 10 * 60_000) return null;
  const frozen = s.metrics?.databases?.databases.filter((d) => d.frozen).length ?? 0;
  return (<>
    <span>CPU <b>{Math.round(h.cpu_pct)}%</b></span><span>memory <b>{pct(h.mem_used, h.mem_total)}%</b></span>
    <span>disk <b className={pct(h.disk_used, h.disk_total) >= 90 ? "danger" : ""}>{pct(h.disk_used, h.disk_total)}%</b> ({bytes(h.disk_total - h.disk_used)} free)</span>
    {frozen > 0 && <span className="danger">{frozen} preview database{frozen === 1 ? "" : "s"} frozen</span>}</>);
}

export const dynamic = "force-dynamic";

export default async function Overview({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);            // the layout already returned 404 for non-members
  const canServers = atLeast(org.role, CAN.manageServers), canProjects = atLeast(org.role, CAN.manageProjects);
  const [servers, projects, jobs] = await Promise.all([
    q<{ id: string; name: string; last_seen_at: Date | null; agent_version: string | null; enrolled: boolean; metrics: Metrics | null; metrics_at: Date | null }>(
      "SELECT id, name, last_seen_at, agent_version, agent_key_hash IS NOT NULL AS enrolled, metrics, metrics_at FROM servers WHERE org_id = $1 ORDER BY name", [org.id]),
    q<{ id: string; app: string; repo: string; server: string; prod_branch: string; envs: string[] | null; last_status: string | null; last_at: Date | null }>(
      `SELECT p.id, p.app, p.repo, s.name AS server, p.prod_branch,
              (SELECT array_agg(env ORDER BY env = 'prod' DESC, env) FROM (
                 SELECT DISTINCT ON (env) env, action FROM jobs WHERE project_id = p.id AND status = 'succeeded'
                    AND action IN ('deploy', 'redeploy', 'destroy') ORDER BY env, finished_at DESC) l WHERE action <> 'destroy') AS envs,
              (SELECT status FROM jobs WHERE project_id = p.id AND action IN ('deploy', 'redeploy') ORDER BY created_at DESC LIMIT 1) AS last_status,
              (SELECT created_at FROM jobs WHERE project_id = p.id AND action IN ('deploy', 'redeploy') ORDER BY created_at DESC LIMIT 1) AS last_at
         FROM projects p JOIN servers s ON s.id = p.server_id WHERE p.org_id = $1 ORDER BY p.app`, [org.id]),
    q<{ id: string; app: string; action: string; env: string; status: string; requested_by: string; params: { op?: string } | null; created_at: Date }>(
      `SELECT j.id, p.app, j.action, j.env, j.status, j.requested_by, j.params, j.created_at FROM jobs j JOIN projects p ON p.id = j.project_id
        WHERE p.org_id = $1 AND j.action <> 'logs' ORDER BY j.created_at DESC LIMIT 12`, [org.id]),
  ]);
  const online = (d: Date | null) => !!d && Date.now() - new Date(d).getTime() < 120_000;

  return (
    <>
      <div className="page-head"><h1>{org.name}</h1>
        <p>{projects.length} {projects.length === 1 ? "project" : "projects"}, {projects.reduce((n, p) => n + (p.envs ?? []).length, 0)} environments running on {servers.filter((s) => online(s.last_seen_at)).length} of {servers.length} {servers.length === 1 ? "server" : "servers"} online. You are {org.role} here.</p></div>

      <div className="card-head"><h2>Projects</h2></div>
      {projects.length === 0 && !(canProjects && servers.length > 0) ? <p className="empty">No projects yet.</p> : (
        <div className="tiles">
          {projects.map((p) => (
            <Link key={p.id} href={`/o/${org.slug}/projects/${p.id}`} className="tile">
              <b>{p.app}</b> {p.last_status && <StatusBadge status={p.last_status} />}
              <div className="row-sub">{p.repo} · {p.server}{p.last_at && ` · deployed ${ago(p.last_at)}`}</div>
              <div className="tile-envs">{(p.envs ?? []).length === 0 ? <span className="kv">nothing running yet</span>
                : (p.envs ?? []).slice(0, 6).map((e) => <Badge key={e} tone={e === "prod" ? "good" : "info"}>{e}</Badge>)}
                {(p.envs ?? []).length > 6 && <span className="kv">+{(p.envs ?? []).length - 6}</span>}</div>
            </Link>))}
          {canProjects && servers.length > 0 && (
            <div className="tile tile-new"><AddPanel label="Add a project" open={projects.length === 0}><AddProject org={org.slug} servers={servers} /></AddPanel></div>)}
        </div>)}

      <Card title="Servers">
        <List empty="No servers yet.">
          {servers.map((s) => (
            <Row key={s.id}
              title={<><span className={`dot${online(s.last_seen_at) ? " on" : ""}`} />{s.name}</>}
              sub={<>{s.enrolled ? `agent ${s.agent_version ?? "?"} · seen ${ago(s.last_seen_at)}` : "waiting for the install command to run"}
                {vitals(s) && <><br /><span className="vitals">{vitals(s)}</span></>}</>}
              right={canServers ? <Reenroll org={org.slug} server={s.id} /> : undefined} />))}
        </List>
        {canServers && <AddPanel label="Add a server" open={servers.length === 0}><AddServer org={org.slug} /></AddPanel>}
      </Card>

      <Card title="Recent activity">
        <List empty="Nothing yet. Open a pull request in a connected repo.">
          {jobs.map((j) => (
            <Row key={j.id} href={`/o/${org.slug}/jobs/${j.id}`}
              title={<>{j.app}: {what(j)}</>} badge={<StatusBadge status={j.status} />}
              sub={`${who(j.requested_by)} · ${ago(j.created_at)}`} />))}
        </List>
      </Card>

    </>
  );
}
