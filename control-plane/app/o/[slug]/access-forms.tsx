"use client";
import { useActionState, useState } from "react";
import { groupAction, guestAction, savePreviewAccess, tokenAction, type Result } from "./actions";

function Message({ r }: { r: Result }) {
  if (r?.error) return <p className="error" role="alert">{r.error}</p>;
  if (r?.message) return <p className="ok" role="status">{r.message}</p>;
  return null;
}
const Hidden = ({ v }: { v: Record<string, string> }) => <>{Object.entries(v).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}</>;
const date = (d: Date | string) => new Date(d).toISOString().slice(0, 16).replace("T", " ");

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
      {others.length > 0 && <form action={action} className="inline copy"><Hidden v={{ org, op: "add", group: group.id }} />
        <select name="user" aria-label={`Add to ${group.name}`}>{others.map((o) => <option key={o.user_id} value={o.user_id}>{o.login}</option>)}</select>
        <button className="small">Add</button></form>}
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
  const initial = access === "password" ? "password" : members;
  const [mode, setMode] = useState(initial);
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
      <label className={`choice${mode === "password" ? " on" : ""}`}><input type="radio" name="access" value="password" checked={mode === "password"} onChange={() => setMode("password")} />
        <span><b>Shared password</b><br /><span className="hint">The server&apos;s single preview password. Guest links and tokens don&apos;t apply.</span></span></label>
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
    {links.length > 0 && <table className="cards"><thead><tr><th>For</th><th>Previews</th><th>Expires</th><th>Last used</th><th></th></tr></thead><tbody>
      {links.map((l) => (
        <tr key={l.id}><td data-label="For"><b>{l.label}</b></td><td data-label="Previews">{l.env || "all"}</td>
          <td data-label="Expires">{l.active ? date(l.expires_at) : <span className="muted">expired</span>}</td>
          <td data-label="Last used">{l.last_used_at ? date(l.last_used_at) : <span className="muted">never</span>}</td>
          <td data-label="">{l.active && <form action={action} className="inline"><Hidden v={{ org, project, op: "revoke", id: l.id }} />
            <button className="quiet danger">Withdraw</button></form>}</td></tr>))}
    </tbody></table>}
    <form className="row" action={action}><Hidden v={{ org, project, op: "create" }} />
      <label>For<input name="label" placeholder="Client: Ama at Acme" required maxLength={60} /></label>
      <label>Previews<select name="env"><option value="">all previews</option>{envs.map((e) => <option key={e} value={e}>{e} only</option>)}</select></label>
      <label>Expires after<select name="hours" defaultValue="72">{HOURS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <button className="small" disabled={pending}>Create link</button></form>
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
    {tokens.length > 0 && <table className="cards"><thead><tr><th>Name</th><th>Previews</th><th>Expires</th><th>Created by</th><th></th></tr></thead><tbody>
      {tokens.map((t) => (
        <tr key={t.jti}><td data-label="Name"><b>{t.name}</b></td><td data-label="Previews">{t.env || "all"}</td>
          <td data-label="Expires">{t.active ? date(t.expires_at) : <span className="muted">expired</span>}</td>
          <td data-label="Created by">{t.created_by ?? "—"}</td>
          <td data-label="">{t.active && <form action={action} className="inline" onSubmit={(e) => { if (!confirm(`Revoke ${t.name}?`)) e.preventDefault(); }}>
            <Hidden v={{ org, project, op: "revoke", jti: t.jti }} /><button className="quiet danger">Revoke</button></form>}</td></tr>))}
    </tbody></table>}
    <form className="row" action={action}><Hidden v={{ org, project, op: "create" }} />
      <label>Name<input name="name" placeholder="e2e tests" required maxLength={60} /></label>
      <label>Previews<select name="env"><option value="">all previews</option>{envs.map((e) => <option key={e} value={e}>{e} only</option>)}</select></label>
      <label>Expires after<select name="days" defaultValue="30"><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></select></label>
      <button className="small" disabled={pending}>Create token</button></form>
    {r?.token && <div className="notice"><p>Give this to the agent. It isn&apos;t shown again; treat it like a password.</p>
      <pre>{r.token}</pre><p className="hint">Use it as a header:</p>
      <pre>{`curl -H "X-Preview-Token: <token>" ${previewUrl || "https://<preview address>"}`}</pre></div>}
    <Message r={r} />
  </>);
}
