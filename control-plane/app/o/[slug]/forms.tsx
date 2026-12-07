"use client";
import { useActionState, useState } from "react";
import { addByLogin, addProject, addServer, changeRole, invite, reenrollServer, remove, saveTracking, type Result } from "./actions";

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
      <TrackingFields />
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

/** What a project deploys: each long-lived environment follows one branch (or is off), and previews are on or off.
 *  Every other branch is ignored. Used when adding a project and in its Settings. */
export function TrackingFields({ t }: { t?: { prod_branch: string; staging_branch: string; develop_branch: string; previews: boolean } }) {
  const init = t ?? { prod_branch: "main", staging_branch: "", develop_branch: "", previews: true };
  const [on, setOn] = useState({ prod: !!init.prod_branch, staging: !!init.staging_branch, develop: !!init.develop_branch });
  const rows: [keyof typeof on, string, string, string][] = [
    ["prod", "Production", init.prod_branch || "main", "Every push to this branch deploys production."],
    ["staging", "Staging", init.staging_branch || "staging", "A long-lived staging environment."],
    ["develop", "Develop", init.develop_branch || "develop", "A long-lived development environment."],
  ];
  return (<fieldset className="pick tracking">
    <legend>What deploys</legend>
    {rows.map(([env, label, branch, hint]) => (
      <div key={env} className="track-row">
        <label className="check"><input type="checkbox" name={`${env}_on`} checked={on[env]} onChange={(e) => setOn({ ...on, [env]: e.target.checked })} /> {label}</label>
        {on[env] ? <label className="track-branch">from branch<input name={`${env}_branch`} defaultValue={branch} required pattern="[A-Za-z0-9._/\-]{1,200}"
            autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
          : <span className="hint">off</span>}
        {on[env] && <span className="hint track-hint">{hint}</span>}
      </div>))}
    <div className="track-row">
      <label className="check"><input type="checkbox" name="previews" defaultChecked={init.previews} /> Previews for pull requests</label>
      <span className="hint track-hint">Each pull request gets its own environment, removed when it closes.</span>
    </div>
    <p className="hint">Pushes to any other branch are ignored: the workflow asks Shiplet first and skips without building.</p>
  </fieldset>);
}

export function EditTracking({ org, project, t }: { org: string; project: string; t: { prod_branch: string; staging_branch: string; develop_branch: string; previews: boolean } }) {
  const [r, action, pending] = useActionState(saveTracking, null);
  return (<>
    <form className="stack" action={action}><input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} />
      <TrackingFields t={t} />
      <button className="small" disabled={pending}>{pending ? "Saving…" : "Save"}</button></form>
    <Message r={r} />
  </>);
}
