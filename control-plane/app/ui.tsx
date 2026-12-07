// Small shared pieces for the dashboard: status badges, list rows, tabs, collapsible "add" panels, plain-language
// labels for jobs and people, relative times. Server components (no client JS).
import Link from "next/link";
import type { ReactNode } from "react";

export function ago(d: Date | string | null | undefined) {
  if (!d) return "never";
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 0) {                                   // in the future: expiries
    const f = -s;
    return f < 3600 ? `in ${Math.max(1, Math.round(f / 60))} min` : f < 172800 ? `in ${Math.round(f / 3600)} h` : `in ${Math.round(f / 86400)} days`;
  }
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return new Date(d).toISOString().slice(0, 10);
}

type Tone = "good" | "bad" | "busy" | "idle" | "info";
export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`badge2 ${tone}`}>{children}</span>;
}
export function StatusBadge({ status }: { status: string }) {
  const tone: Tone = status === "succeeded" ? "good" : status === "failed" ? "bad" : status === "running" ? "busy" : "idle";
  const label = { succeeded: "done", failed: "failed", running: "running", queued: "queued" }[status] ?? status;
  return <Badge tone={tone}>{label}</Badge>;
}

/** One line of a list: a title with an optional badge, a muted second line, and something on the right. */
export function Row({ title, badge, sub, right, href }: { title: ReactNode; badge?: ReactNode; sub?: ReactNode; right?: ReactNode; href?: string }) {
  const main = (<div className="row-main"><div className="row-title">{title}{badge && <> {badge}</>}</div>{sub && <div className="row-sub">{sub}</div>}</div>);
  return (
    <li className="row2">
      {href ? <Link href={href} className="row-link">{main}</Link> : main}
      {right && <div className="row-right">{right}</div>}
    </li>);
}
export function List({ children, empty }: { children: ReactNode; empty?: ReactNode }) {
  const has = Array.isArray(children) ? children.length > 0 : !!children;
  return has ? <ul className="list2">{children}</ul> : <p className="empty">{empty}</p>;
}

/** Sticky tab bar; the current tab comes from ?tab=. */
export function Tabs({ base, current, tabs }: { base: string; current: string; tabs: [string, string, number?][] }) {
  return (
    <nav className="tabs" aria-label="Sections">
      {tabs.map(([id, label, count]) => (
        <Link key={id} href={id === tabs[0][0] ? base : `${base}?tab=${id}`} className={current === id ? "on" : ""} aria-current={current === id ? "page" : undefined}>
          {label}{count ? <span className="count">{count}</span> : null}</Link>))}
    </nav>);
}

/** A collapsed "+ Add something" that opens into its form. */
export function AddPanel({ label, children, open }: { label: string; children: ReactNode; open?: boolean }) {
  return (<details className="add" open={open}><summary>{label}</summary><div className="add-body">{children}</div></details>);
}

export function Card({ title, action, children }: { title?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (<section className="card2">{(title || action) && <div className="card-head">{title && <h2>{title}</h2>}{action}</div>}{children}</section>);
}

/** Who asked for a job, in words. */
export function who(requested: string) {
  if (!requested) return "someone";
  if (requested.startsWith("repo:")) return "GitHub";
  if (requested.startsWith("user:")) return requested.slice(5);
  if (requested === "control-plane") return "the system";
  return requested;
}

/** What a job did, in words. */
export function what(j: { action: string; env: string; params?: { op?: string; source?: string } | null }) {
  if (j.action === "sync-vars") return "sent variables to the server";
  if (j.action === "deploy") return `deployed ${j.env}`;
  if (j.action === "redeploy") return `redeployed ${j.env}`;
  if (j.action === "destroy") return `removed ${j.env}`;
  if (j.action === "logs") return `read the output of ${j.env}`;
  if (j.action === "db") {
    const op = j.params?.op ?? j.env;
    return ({ info: `checked databases of ${j.env}`, create: `created databases of ${j.env}`, wipe: `wiped data of ${j.env}`,
      seed: `copied data into ${j.env}`, template: "built preview data", "drop-template": "reset preview data to empty",
      settings: "updated server settings" } as Record<string, string>)[op] ?? `database: ${op}`;
  }
  return `${j.action} ${j.env}`;
}

/** Audit lines in words. */
export function auditLine(a: { actor: string; action: string; detail: string }) {
  const actor = a.actor.replace(/^user:|^admin:|^repo:|^agent:|^guest:/, (m) => (m === "admin:" ? "admin " : m === "guest:" ? "guest " : m === "agent:" ? "server " : ""));
  const words: Record<string, string> = {
    "var:set": "set variable", "secret:set": "set secret", "var:delete": "deleted variable", "member:add": "added", "member:remove": "removed",
    "member:role": "changed role:", "member:invite": "created an invite for a", "member:join": "joined", "member:leave": "left",
    "preview:open": "opened preview", "org:create": "created the organization", "org:rename": "renamed the organization",
    "server:add": "added server", "project:add": "added project", "project:remove": "removed project", "group:create": "created group",
    "group:add": "added to group", "group:remove": "removed from group", "guest:create": "created a share link", "guest:revoke": "withdrew a share link",
    "token:create": "created a token", "token:revoke": "revoked a token", "env:redeploy": "redeployed", "env:destroy": "removed",
  };
  return `${actor} ${words[a.action] ?? a.action.replace(":", " ")} ${a.detail.replace(/ job=[0-9a-f-]+/, "")}`.trim();
}

/** An environment's address: shown in full (people copy and check it), opened in a new tab. */
export function OpenLink({ url, label }: { url: string; label?: ReactNode }) {
  return <a className="open-link" href={url} target="_blank" rel="noopener noreferrer">{label ?? url.replace(/^https:\/\//, "")}<span aria-hidden="true"> ↗</span><span className="sr-only"> (opens in a new tab)</span></a>;
}

/** The Shiplet mark: a bow cutting a wave line. */
export function Brand({ href = "/dashboard" }: { href?: string }) {
  return (<Link href={href} className="brand" aria-label="Shiplet home">
    <svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" className="brand-bg" />
      <path d="M9 19.5 16 9l7 10.5" className="brand-bow" /><path d="M7 23.5c3 0 3-1.6 6-1.6s3 1.6 6 1.6 3-1.6 6-1.6" className="brand-wave" /></svg>
    <span>Shiplet</span></Link>);
}
