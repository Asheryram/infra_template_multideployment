"use client";
import { useActionState } from "react";
import { addByLogin, addProject, addServer, changeRole, invite, reenrollServer, remove, type Result } from "./actions";

const ROLE_HELP: Record<string, string> = {
  viewer: "viewer: sees deploys and previews", operator: "operator: + redeploys",
  maintainer: "maintainer: + manages projects", admin: "admin: + servers and members",
};

function Message({ r }: { r: Result }) {
  if (r?.error) return <p className="error" role="alert">{r.error}</p>;
  if (r?.message) return <p className="ok" role="status">{r.message}</p>;
  if (r?.command) return (
    <div className="notice"><p>Run this on the server within an hour. The token works once and is not shown again.</p><pre>{r.command}</pre></div>);
  if (r?.link) return (
    <div className="notice"><p>Send this link to the person. It works once, for 7 days, and is not shown again.</p><pre>{r.link}</pre></div>);
  return null;
}

export function AddServer({ org }: { org: string }) {
  const [r, action, pending] = useActionState(addServer, null);
  return (<>
    <form className="row" action={action}><input type="hidden" name="org" value={org} />
      <label>Server name<input name="name" placeholder="vps-1" required /></label>
      <button disabled={pending}>Add server</button></form>
    <Message r={r} />
  </>);
}

export function Reenroll({ org, server }: { org: string; server: string }) {
  const [r, action, pending] = useActionState(reenrollServer, null);
  return (<>
    <form action={action}><input type="hidden" name="org" value={org} /><input type="hidden" name="server" value={server} />
      <button className="quiet" disabled={pending}>New install command</button></form>
    <Message r={r} />
  </>);
}

export function AddProject({ org, servers }: { org: string; servers: { id: string; name: string }[] }) {
  const [r, action, pending] = useActionState(addProject, null);
  return (<>
    <form className="row" action={action}><input type="hidden" name="org" value={org} />
      <label>App (name in infra.yml)<input name="app" placeholder="shop" required /></label>
      <label>GitHub repo<input name="repo" placeholder="acme/shop" required /></label>
      <label>Server<select name="server">{servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Production branch<input name="prod_branch" defaultValue="main" /></label>
      <button disabled={pending || !servers.length}>Add project</button></form>
    {!servers.length && <p className="muted">Add a server first.</p>}
    <Message r={r} />
    {r?.projectId && (<div className="notice">
      <p>Add this to the repo as an Actions <b>variable</b> (not a secret: it only works from that repo):</p>
      <pre>INFRA_PROJECT_ID={r.projectId}</pre></div>)}
  </>);
}

export function AddByLogin({ org, roles }: { org: string; roles: string[] }) {
  const [r, action, pending] = useActionState(addByLogin, null);
  return (<>
    <form className="row" action={action}><input type="hidden" name="org" value={org} />
      <label>GitHub username<input name="login" placeholder="octocat" required autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
      <label>Role<select name="role" defaultValue="operator">{roles.map((x) => <option key={x} value={x}>{ROLE_HELP[x] ?? x}</option>)}</select></label>
      <button disabled={pending}>{pending ? "Adding…" : "Add member"}</button></form>
    <Message r={r} />
  </>);
}

export function Invite({ org, canInviteAdmins }: { org: string; canInviteAdmins: boolean }) {
  const [r, action, pending] = useActionState(invite, null);
  return (<>
    <form className="row" action={action}><input type="hidden" name="org" value={org} />
      <label>Role<select name="role" defaultValue="operator">
        <option value="viewer">viewer: sees deploys and previews</option>
        <option value="operator">operator: + redeploys</option>
        <option value="maintainer">maintainer: + manages projects</option>
        {canInviteAdmins && <option value="admin">admin: + servers and members</option>}
      </select></label>
      <button disabled={pending}>Create invite link</button></form>
    <Message r={r} />
  </>);
}

export function RoleSelect({ org, user, role, roles }: { org: string; user: string; role: string; roles: string[] }) {
  const [r, action, pending] = useActionState(changeRole, null);
  return (<>
    <form action={action} className="inline"><input type="hidden" name="org" value={org} /><input type="hidden" name="user" value={user} />
      <select name="role" defaultValue={role} disabled={pending} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
        {roles.map((x) => <option key={x} value={x}>{x}</option>)}</select></form>
    {r?.error && <p className="error">{r.error}</p>}
  </>);
}

export function Remove({ org, user, label }: { org: string; user: string; label: string }) {
  const [r, action, pending] = useActionState(remove, null);
  return (<>
    <form action={action} className="inline" onSubmit={(e) => { if (!confirm(label === "Leave" ? "Leave this organization?" : "Remove this person from the organization?")) e.preventDefault(); }}><input type="hidden" name="org" value={org} /><input type="hidden" name="user" value={user} />
      <button className="quiet danger" disabled={pending}>{label}</button></form>
    {r?.error && <p className="error">{r.error}</p>}
  </>);
}
