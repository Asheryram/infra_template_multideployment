"use client";
import { useActionState, useState } from "react";
import { groupAction, guestAction, savePreviewAccess, savePreviewLock, savePreviewPublic, tokenAction, type Result } from "./actions";
import { AddPanel, Badge, List, Row, ago } from "../../ui";

function Message({ r }: { r: Result }) {
  if (r?.error) return <p className="error" role="alert">{r.error}</p>;
  if (r?.message) return <p className="ok" role="status">{r.message}</p>;
  return null;
}
const Hidden = ({ v }: { v: Record<string, string> }) => <>{Object.entries(v).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}</>;
const envLabel = (list: string) => (list ? list.split(",").join(", ") : "all previews");

/** Tick the previews a link or token covers; "all" also covers previews opened later. */
function PickPreviews({ envs }: { envs: string[] }) {
  const [all, setAll] = useState(envs.length === 0);
  return (<fieldset className="pick">
    <legend>Previews</legend>
    <label className="check"><input type="checkbox" name="all_envs" checked={all} onChange={(e) => setAll(e.target.checked)} />
      {" "}All previews <span className="muted">(including future ones)</span></label>
    {!all && (envs.length === 0
      ? <p className="hint">No previews are running. Tick &quot;All previews&quot; to cover the ones that open later.</p>
      : <span className="checks">{envs.map((e) => (
          <label key={e} className="check"><input type="checkbox" name="env" value={e} /> {e}</label>))}</span>)}
  </fieldset>);
}

// ── groups page ─────────────────────────────────────────────────────────────────────────────────────────────────────
export function NewGroup({ org }: { org: string }) {
  const [r, action, pending] = useActionState(groupAction, null);
  return (<><form className="row" action={action}><Hidden v={{ org, op: "create" }} />
    <label>Group name<input name="name" placeholder="QA" required maxLength={40} /></label>
    <button disabled={pending}>Create group</button></form><Message r={r} /></>);
}

export function GroupCard({ org, group, others, canManage }: {
  org: string; group: { id: string; name: string; members: { user_id: string; login: string }[] };
  others: { user_id: string; login: string }[]; canManage: boolean;
}) {
  const [r, action, pending] = useActionState(groupAction, null);
  return (<div className="group">
    <h3>{group.name} <span className="muted">({group.members.length})</span></h3>
    {group.members.length === 0 ? <p className="muted">Nobody yet.</p> : (
      <ul className="plain">{group.members.map((m) => (
        <li key={m.user_id}>{m.login}
          {canManage && <form action={action} className="inline"><Hidden v={{ org, op: "remove", group: group.id, user: m.user_id }} />
            {" "}<button className="quiet danger" disabled={pending}>Remove</button></form>}</li>))}</ul>)}
    {canManage && (<div className="actions">
      {others.length > 0 && <AddPanel label={`Add people to ${group.name}`}>
        <form className="stack" action={action}><Hidden v={{ org, op: "add", group: group.id }} />
          <fieldset className="pick"><legend>Members of the organization</legend><span className="checks">{others.map((o) => (
            <label key={o.user_id} className="check"><input type="checkbox" name="user" value={o.user_id} /> {o.login}</label>))}</span></fieldset>
          <button className="small" disabled={pending}>Add selected</button></form></AddPanel>}
      <form action={action} className="inline" onSubmit={(e) => { if (!confirm(`Delete the group ${group.name}? Projects that use it stop letting its members in.`)) e.preventDefault(); }}>
        <Hidden v={{ org, op: "delete", group: group.id }} /><button className="quiet danger small" disabled={pending}>Delete group</button></form>
    </div>)}
    <Message r={r} />
  </div>);
}

// ── project: who can open previews ──────────────────────────────────────────────────────────────────────────────────
export function MembersAccess({ org, project, orgName, access, members, groups, chosen }: {
  org: string; project: string; orgName: string; access: string; members: string;
  groups: { id: string; name: string; count: number }[]; chosen: string[];
}) {
  const [r, action, pending] = useActionState(savePreviewAccess, null);
  const [mode, setMode] = useState(members);
  return (<>
    <form className="stack" action={action}><Hidden v={{ org, project }} />
      <label className={`choice${mode === "all" ? " on" : ""}`}><input type="radio" name="access" value="all" checked={mode === "all"} onChange={() => setMode("all")} />
        <span><b>Everyone in {orgName}</b><br /><span className="hint">Any member, signed in with GitHub.</span></span></label>
      <label className={`choice${mode === "groups" ? " on" : ""}`}><input type="radio" name="access" value="groups" checked={mode === "groups"} onChange={() => setMode("groups")} />
        <span><b>Owners, admins and chosen groups</b><br /><span className="hint">Other members only if they&apos;re in one of these groups.</span>
          {mode === "groups" && (groups.length === 0
            ? <span className="hint"><br />No groups yet: create them on the Groups page.</span>
            : <span className="checks">{groups.map((g) => (
                <label key={g.id} className="check"><input type="checkbox" name="group" value={g.id} defaultChecked={chosen.includes(g.id)} /> {g.name} <span className="muted">({g.count})</span></label>))}</span>)}
        </span></label>
      <button className="small" disabled={pending}>Save</button>
    </form>
    <Message r={r} />
  </>);
}

const HOURS = [["24", "1 day"], ["72", "3 days"], ["168", "7 days"], ["720", "30 days"], ["1", "1 hour"]];
export function GuestLinks({ org, project, envs, links }: {
  org: string; project: string; envs: string[];
  links: { id: string; label: string; env: string; expires_at: Date; created_by: string | null; last_used_at: Date | null; active: boolean }[];
}) {
  const [r, action, pending] = useActionState(guestAction, null);
  return (<>
    <List empty="No share links yet.">{links.map((l) => (
      <Row key={l.id} title={l.label} badge={<Badge tone={l.active ? "info" : "idle"}>{envLabel(l.env)}</Badge>}
        sub={`${l.active ? `expires ${ago(l.expires_at)}` : "expired"} · used ${ago(l.last_used_at)}`}
        right={l.active ? <form action={action} className="inline"><Hidden v={{ org, project, op: "revoke", id: l.id }} />
          <button className="quiet danger">Withdraw</button></form> : undefined} />))}
    </List>
    <AddPanel label="Create a share link">
    <form className="row" action={action}><Hidden v={{ org, project, op: "create" }} />
      <label>For<input name="label" placeholder="Client: Ama at Acme" required maxLength={60} /></label>
      <PickPreviews envs={envs} />
      <label>Expires after<select name="hours" defaultValue="72">{HOURS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <button className="small" disabled={pending}>Create link</button></form>
    </AddPanel>
    {r?.link && <div className="notice"><p>Send this link. It works for anyone who has it until it expires; it isn&apos;t shown again.</p><pre>{r.link}</pre></div>}
    <Message r={r} />
  </>);
}

export function AgentTokens({ org, project, envs, tokens, previewUrl }: {
  org: string; project: string; envs: string[]; previewUrl: string;
  tokens: { jti: string; name: string; env: string; expires_at: Date; created_by: string | null; active: boolean }[];
}) {
  const [r, action, pending] = useActionState(tokenAction, null);
  return (<>
    <List empty="No tokens yet.">{tokens.map((t) => (
      <Row key={t.jti} title={t.name} badge={<Badge tone={t.active ? "info" : "idle"}>{envLabel(t.env)}</Badge>}
        sub={`${t.active ? `expires ${ago(t.expires_at)}` : "expired"} · by ${t.created_by ?? "?"}`}
        right={t.active ? <form action={action} className="inline" onSubmit={(e) => { if (!confirm(`Revoke ${t.name}?`)) e.preventDefault(); }}>
          <Hidden v={{ org, project, op: "revoke", jti: t.jti }} /><button className="quiet danger">Revoke</button></form> : undefined} />))}
    </List>
    <AddPanel label="Create a token">
    <form className="row" action={action}><Hidden v={{ org, project, op: "create" }} />
      <label>Name<input name="name" placeholder="e2e tests" required maxLength={60} /></label>
      <PickPreviews envs={envs} />
      <label>Expires after<select name="days" defaultValue="30"><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></select></label>
      <button className="small" disabled={pending}>Create token</button></form>
    </AddPanel>
    {r?.token && <div className="notice"><p>Give this to the agent. It isn&apos;t shown again; treat it like a password.</p>
      <pre>{r.token}</pre><p className="hint">Use it as a header:</p>
      <pre>{`curl -H "X-Preview-Token: <token>" ${previewUrl || "https://<preview address>"}`}</pre></div>}
    <Message r={r} />
  </>);
}

/** Admins have the last word: previews keep sign-in on even if a pull request's infra.yml turns it off. */
export function SignInLock({ org, project, locked }: { org: string; project: string; locked: boolean }) {
  const [r, action, pending] = useActionState(savePreviewLock, null);
  return (<form action={action} className="stack">
    <Hidden v={{ org, project }} />
    <label className="check"><input type="checkbox" name="locked" defaultChecked={locked} />{" "}Previews always need sign-in</label>
    <p className="hint">A pull request deploys its own <code>infra.yml</code> before anyone reviews it, so it could set <code>auth: false</code> and
      open its own preview. With this on, previews keep sign-in whatever <code>infra.yml</code> says, including a service set
      open on purpose (like an API the browser calls). Applies from each preview&apos;s next deploy.</p>
    <button disabled={pending}>{pending ? "Saving…" : "Save"}</button>
    <Message r={r} />
  </form>);
}

/** Open one preview to anyone with its address, for a while; it closes by itself. */
export function PublicPreviews({ org, project, previews, open }: { org: string; project: string; previews: string[]; open: Record<string, string> }) {
  const [r, action, pending] = useActionState(savePreviewPublic, null);
  const now = Date.now();
  const live = Object.entries(open).filter(([, until]) => new Date(until).getTime() > now);
  return (<>
    {live.length > 0 && (
      <List>
        {live.map(([env, until]) => (
          <Row key={env} title={env} badge={<Badge tone="busy">open to everyone</Badge>}
            sub={`until ${new Date(until).toUTCString().replace(/:\d\d GMT$/, " UTC")}`}
            right={<form action={action}><Hidden v={{ org, project, env, hours: "0" }} /><button className="small" disabled={pending}>Close now</button></form>} />))}
      </List>)}
    {previews.length > 0 ? (
      <form action={action} className="row">
        <Hidden v={{ org, project }} />
        <label>Preview<select name="env">{previews.map((e) => <option key={e} value={e}>{e}</option>)}</select></label>
        <label>For<select name="hours" defaultValue="24">
          <option value="1">1 hour</option><option value="24">1 day</option><option value="72">3 days</option><option value="168">7 days</option></select></label>
        <button disabled={pending}>{pending ? "Opening…" : "Open to everyone"}</button>
      </form>) : <p className="empty">No preview is running.</p>}
    <Message r={r} />
  </>);
}
