import Link from "next/link";
import { bytes, fleet, pct, risk, type FleetServer } from "@/lib/metrics";
import { Badge, Card, ago } from "../../ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Servers" };

const tone = (p: number) => (p >= 90 ? "bad" : p >= 75 ? "busy" : "good");

/** One labelled bar: what fraction of something is used. */
function Meter({ label, used, total, text }: { label: string; used: number; total: number; text: string }) {
  const p = pct(used, total);
  return (<div className="meter">
    <div className="meter-head"><span>{label}</span><b className={`meter-${tone(p)}`}>{p}%</b></div>
    <div className="meter-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} aria-label={label}>
      <span className={`meter-${tone(p)}`} style={{ width: `${Math.min(100, p)}%` }} /></div>
    <div className="meter-sub">{text}</div>
  </div>);
}

function ServerCard({ s }: { s: FleetServer }) {
  const m = s.metrics, h = m?.host, stale = !s.metrics_at || Date.now() - new Date(s.metrics_at).getTime() > 10 * 60_000;
  const online = !!s.last_seen_at && Date.now() - new Date(s.last_seen_at).getTime() < 120_000;
  const dbs = m?.databases?.databases ?? [];
  const frozen = dbs.filter((d) => d.frozen);
  const dd = m?.docker_disk ?? [];
  // images and build cache only: unused volumes can hold data, so they're never suggested for deletion
  const reclaim = dd.filter((x) => /image|build/i.test(x.type)).reduce((n, x) => n + x.reclaimable, 0);
  return (<Card title={<><span className={`dot${online ? " on" : ""}`} />{s.name}</>}
    action={<span className="kv"><Link href={`/o/${s.org_slug}`}>{s.org_name}</Link> · agent {s.agent_version ?? "?"}</span>}>
    {stale && <p className="notice">{s.metrics_at ? `No readings for ${ago(s.metrics_at).replace(" ago", "")}.` : "No readings yet."}
      {" "}{online ? "The agent is connected: update it to 0.4.8 or later to send readings." : `The agent was last seen ${ago(s.last_seen_at)}.`}</p>}
    {h && (<div className={`meters${stale ? " stale" : ""}`} title={stale ? "Old readings" : undefined}>
      <Meter label="CPU" used={h.cpu_pct} total={100} text={`${h.cpus} cores · load ${h.load.map((x) => x.toFixed(2)).join(" ")}`} />
      <Meter label="Memory" used={h.mem_used} total={h.mem_total} text={`${bytes(h.mem_used)} of ${bytes(h.mem_total)}`} />
      <Meter label="Disk" used={h.disk_used} total={h.disk_total} text={`${bytes(h.disk_total - h.disk_used)} free of ${bytes(h.disk_total)}`} />
    </div>)}
    {h && !stale && pct(h.disk_used, h.disk_total) >= 75 && reclaim >= 1024 ** 3 && <p className="notice">{bytes(reclaim)} of Docker
      leftovers (unused images, build cache) can be removed safely: on the server run <code>docker image prune -a -f &amp;&amp; docker builder prune -f</code>.</p>}
    {m?.databases?.disk.low && <p className="error">Postgres&apos; disk is nearly full: every preview database is read-only and no new ones are created.</p>}
    {frozen.length > 0 && <p className="hint">{frozen.length} preview database{frozen.length === 1 ? " is" : "s are"} frozen by the size limit
      ({bytes(m?.databases?.preview_max_bytes ?? 0)}): {frozen.map((d) => `${d.app}/${d.env}`).join(", ")}.</p>}
    <div className="fleet-cols">
      <div><h3>Largest databases</h3>
        {dbs.length === 0 ? <p className="muted">None reported.</p> : (
          <ul className="plain sizes">{dbs.slice(0, 6).map((d) => (
            <li key={d.name}><span>{d.app}/{d.env} {d.frozen && <Badge tone={d.frozen.startsWith("closed") ? "bad" : "busy"}>{d.frozen.startsWith("closed") ? "closed" : "read-only"}</Badge>}</span>
              <b>{bytes(d.bytes)}</b></li>))}
            {(m?.databases?.other_bytes ?? 0) > 0 && <li className="muted"><span>other databases</span><b>{bytes(m!.databases!.other_bytes)}</b></li>}</ul>)}</div>
      <div><h3>Most memory</h3>
        {(m?.containers ?? []).length === 0 ? <p className="muted">None reported.</p> : (
          <ul className="plain sizes">{m!.containers.slice(0, 6).map((c) => (
            <li key={c.name}><span><code>{c.name}</code></span><b>{bytes(c.mem)}<span className="kv"> · {c.cpu_pct.toFixed(0)}% cpu</span></b></li>))}</ul>)}</div>
      <div><h3>Docker disk</h3>
        {dd.length === 0 ? <p className="muted">None reported.</p> : (
          <ul className="plain sizes">{dd.map((x) => (
            <li key={x.type}><span>{x.type}</span><b>{bytes(x.size)}{x.reclaimable > 0 && <span className="kv"> · {bytes(x.reclaimable)} reclaimable</span>}</b></li>))}</ul>)}</div>
    </div>
    <p className="row-sub">{s.projects} project{s.projects === 1 ? "" : "s"}{s.metrics_at && ` · readings ${ago(s.metrics_at)}`}</p>
  </Card>);
}

export default async function AdminServers() {
  const servers = (await fleet()).sort((a, b) => risk(b) - risk(a));
  const live = servers.filter((s) => s.metrics_at && Date.now() - new Date(s.metrics_at).getTime() < 10 * 60_000);
  const hot = live.filter((s) => risk(s) >= 75).length;
  const frozen = servers.reduce((n, s) => n + (s.metrics?.databases?.databases.filter((d) => d.frozen).length ?? 0), 0);
  return (<>
    <div className="page-head"><h1>Servers</h1>
      <p>{servers.length} server{servers.length === 1 ? "" : "s"} across every organization, {live.length} reporting.
        {hot > 0 ? ` ${hot} need${hot === 1 ? "s" : ""} attention.` : servers.length ? " None is under pressure." : ""}
        {frozen > 0 && ` ${frozen} preview database${frozen === 1 ? " is" : "s are"} frozen by the size limit.`} The fullest first.</p></div>
    {servers.length === 0 ? <Card><p className="empty">No servers yet.</p></Card> : servers.map((s) => <ServerCard key={s.id} s={s} />)}
  </>);
}
