"use client";
import { useActionState } from "react";
import { addProject, addServer, reenrollServer, type Result } from "./actions";

function Secret({ r }: { r: Result }) {
  if (r?.error) return <p className="error">{r.error}</p>;
  if (!r?.command) return null;
  return (
    <div className="notice">
      <p>Run this on the server within an hour. The token works once and is not shown again.</p>
      <pre>{r.command}</pre>
    </div>
  );
}

export function AddServer() {
  const [r, action, pending] = useActionState(addServer, null);
  return (
    <>
      <form className="row" action={action}>
        <label>Server name<input name="name" placeholder="vps-1" required /></label>
        <button disabled={pending}>Add server</button>
      </form>
      <Secret r={r} />
    </>
  );
}

export function Reenroll({ server }: { server: string }) {
  const [r, action, pending] = useActionState(reenrollServer, null);
  return (
    <>
      <form action={action}><input type="hidden" name="server" value={server} /><button className="quiet" disabled={pending}>New install command</button></form>
      <Secret r={r} />
    </>
  );
}

export function AddProject({ servers }: { servers: { id: string; name: string }[] }) {
  const [r, action, pending] = useActionState(addProject, null);
  return (
    <>
      <form className="row" action={action}>
        <label>App (name in infra.yml)<input name="app" placeholder="shop" required /></label>
        <label>GitHub repo<input name="repo" placeholder="acme/shop" required /></label>
        <label>Server<select name="server">{servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Production branch<input name="prod_branch" defaultValue="main" /></label>
        <button disabled={pending || !servers.length}>Add project</button>
      </form>
      {r?.error && <p className="error">{r.error}</p>}
      {r?.projectId && (
        <div className="notice">
          <p>Add this to the repo as an Actions <b>variable</b> (not a secret: it only works from that repo):</p>
          <pre>INFRA_PROJECT_ID={r.projectId}</pre>
        </div>
      )}
    </>
  );
}
