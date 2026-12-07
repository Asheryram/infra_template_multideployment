// Server readings from the agents (POST /api/v1/agent/metrics) and the views built on them. An agent runs on a machine
// the platform doesn't control, so its report is rebuilt field by field here: only known fields, of the right type,
// clamped; anything else is dropped.
import { q } from "./db";

const num = (v: unknown, max = Number.MAX_SAFE_INTEGER) => (typeof v === "number" && Number.isFinite(v) ? Math.min(Math.max(v, 0), max) : 0);
const str = (v: unknown, max = 80) => (typeof v === "string" ? v.replace(/[^\x20-\x7e]/g, "").slice(0, max) : "");
const NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

export type Metrics = {
  agent: string;
  host: { cpu_pct: number; cpus: number; load: number[]; mem_total: number; mem_used: number; disk_total: number; disk_used: number } | null;
  containers: { name: string; cpu_pct: number; mem: number }[];
  docker_disk: { type: string; size: number; reclaimable: number }[];
  databases: { disk: { used_pct: number; free_bytes: number; low: boolean }; preview_max_bytes: number; other_bytes: number;
    databases: { app: string; env: string; name: string; bytes: number; frozen: string }[] } | null;
};

export function clean(b: unknown): Metrics {
  const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const h = o.host && typeof o.host === "object" ? (o.host as Record<string, unknown>) : null;
  const d = o.databases && typeof o.databases === "object" ? (o.databases as Record<string, unknown>) : null;
  const disk = d?.disk && typeof d.disk === "object" ? (d.disk as Record<string, unknown>) : {};
  const arr = (v: unknown, n: number) => (Array.isArray(v) ? v.slice(0, n).filter((x) => x && typeof x === "object") as Record<string, unknown>[] : []);
  return {
    agent: str(o.agent, 20),
    host: h && {
      cpu_pct: num(h.cpu_pct, 100), cpus: num(h.cpus, 4096), load: Array.isArray(h.load) ? h.load.slice(0, 3).map((x) => num(x, 1e4)) : [],
      mem_total: num(h.mem_total), mem_used: num(h.mem_used), disk_total: num(h.disk_total), disk_used: num(h.disk_used),
    },
    containers: arr(o.containers, 12).map((c) => ({ name: str(c.name), cpu_pct: num(c.cpu_pct, 1e5), mem: num(c.mem) })),
    docker_disk: arr(o.docker_disk, 8).map((x) => ({ type: str(x.type, 30), size: num(x.size), reclaimable: num(x.reclaimable) })),
    databases: d && {
      disk: { used_pct: num(disk.used_pct, 100), free_bytes: num(disk.free_bytes), low: disk.low === true },
      preview_max_bytes: num(d.preview_max_bytes), other_bytes: num(d.other_bytes),
      databases: arr(d.databases, 400).filter((x) => NAME.test(str(x.name, 63)))
        .map((x) => ({ app: str(x.app, 40), env: str(x.env, 40), name: str(x.name, 63), bytes: num(x.bytes), frozen: str(x.frozen, 60) })),
    },
  };
}

export async function saveMetrics(serverId: string, body: unknown) {
  await q("UPDATE servers SET metrics = $2, metrics_at = now() WHERE id = $1", [serverId, JSON.stringify(clean(body))]);
}

export type FleetServer = { id: string; name: string; org_name: string; org_slug: string; last_seen_at: Date | null; agent_version: string | null;
  metrics: Metrics | null; metrics_at: Date | null; projects: number };

/** Every server on the platform with its latest readings: the platform admin's view. */
export async function fleet() {
  return q<FleetServer>(
    `SELECT s.id, s.name, o.name AS org_name, o.slug AS org_slug, s.last_seen_at, s.agent_version, s.metrics, s.metrics_at,
            (SELECT count(*)::int FROM projects p WHERE p.server_id = s.id) AS projects
       FROM servers s JOIN organizations o ON o.id = s.org_id ORDER BY o.name, s.name`);
}

export const pct = (used: number, total: number) => (total > 0 ? Math.round((100 * used) / total) : 0);
export function bytes(n: number) {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"], i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i >= 3 ? 1 : 0)} ${u[i]}`;
}
/** How worried to be about a server, 0..100+: the fullest of CPU, memory and disk, with no readings counting as worst. */
export function risk(s: { metrics: Metrics | null; metrics_at: Date | null }) {
  const h = s.metrics?.host;
  if (!h || !s.metrics_at || Date.now() - new Date(s.metrics_at).getTime() > 10 * 60_000) return 200;
  return Math.max(h.cpu_pct, pct(h.mem_used, h.mem_total), pct(h.disk_used, h.disk_total), s.metrics?.databases?.disk.low ? 100 : 0);
}
