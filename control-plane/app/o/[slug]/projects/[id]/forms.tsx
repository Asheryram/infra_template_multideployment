"use client";
import { startTransition, useActionState, useRef, useState } from "react";
import { seal } from "@/lib/client/seal";
import { destroyPreview, redeployEnv, removeProject, removeVariable, savePreviewAccess, saveVariable, type Result } from "../../actions";

function Message({ r }: { r: Result }) {
  if (r?.error) return <p className="error" role="alert">{r.error}</p>;
  if (r?.message) return <p className="ok" role="status">{r.message}</p>;
  return null;
}

const ENVS: { v: string; label: string; admin?: boolean }[] = [
  { v: "preview", label: "Previews (every PR)" },
  { v: "develop", label: "develop" },
  { v: "staging", label: "staging" },
  { v: "prod", label: "Production", admin: true },
  { v: "common", label: "All environments", admin: true },
];

type Props = { org: string; project: string; pubkey: string | null; keyId: string | null; isAdmin: boolean; services: string[] };

/** Add or replace a variable. A secret is encrypted HERE, in the browser, to the server's public key: the plaintext is
 *  never sent anywhere. Plain variables are sent as they are. */
export function VariableForm({ org, project, pubkey, keyId, isAdmin, services }: Props) {
  const [r, action, pending] = useActionState(saveVariable, null);
  const [secret, setSecret] = useState(true);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const envs = ENVS.filter((e) => isAdmin || !e.admin);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLocal(null);
    const f = new FormData(e.currentTarget);
    const value = String(f.get("value") ?? "");
    f.delete("value");                                   // never sent for a secret
    const env = String(f.get("env")), service = String(f.get("service") ?? "").trim(), name = String(f.get("name")).trim();
    if (/[\n\r]/.test(value)) return setLocal("One line only: no line breaks.");
    if (value.includes("'") && value.includes("$")) return setLocal("A value can't contain both ' and $.");
    if (secret) {
      if (!pubkey || !keyId) return setLocal("The server hasn't published its encryption key yet. Update its agent, then reload.");
      setBusy(true);
      try {
        const scope = env + (service ? `.${service}` : "");
        f.set("sealed", await seal(pubkey, value, `${project}/${scope}/${name}`));
        f.set("key_id", keyId);
        f.set("secret", "1");
      } catch {
        setBusy(false);
        return setLocal("This browser couldn't encrypt the value (it needs a secure https page).");
      }
      setBusy(false);
    } else {
      f.set("value", value);
      f.set("secret", "0");
    }
    startTransition(() => action(f));
    form.current?.reset();
  }

  return (<>
    <form ref={form} className="row" onSubmit={submit}>
      <input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} />
      <label>Name<input name="name" placeholder="DATABASE_URL" required pattern="[A-Za-z_][A-Za-z0-9_]{0,127}"
        autoCapitalize="characters" autoCorrect="off" spellCheck={false} /></label>
      <label>Value
        {secret ? <input name="value" type="password" autoComplete="new-password" placeholder="hidden after saving" required />
                : <input name="value" autoComplete="off" spellCheck={false} />}</label>
      <label>Environment<select name="env" defaultValue="preview">{envs.map((e) => <option key={e.v} value={e.v}>{e.label}</option>)}</select></label>
      {services.length > 1 && (
        <label>Service<select name="service" defaultValue=""><option value="">all services</option>
          {services.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>)}
      <label className="check"><input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Secret</label>
      <button disabled={pending || busy}>{busy ? "Encrypting…" : pending ? "Saving…" : "Save"}</button>
    </form>
    <p className="hint">{secret
      ? "Secrets are encrypted in your browser for this project's server only. Nobody can read them back here, not even admins: to change one, save it again."
      : "Plain variables are visible to everyone in the organization. Use a secret for passwords, tokens and keys."}
      {!isAdmin && " Production and all-environment variables need the admin role."}</p>
    {local && <p className="error" role="alert">{local}</p>}
    <Message r={r} />
  </>);
}

export function DeleteVariable({ org, project, scope, name }: { org: string; project: string; scope: string; name: string }) {
  const [r, action, pending] = useActionState(removeVariable, null);
  return (<>
    <form action={action} className="inline" onSubmit={(e) => { if (!confirm(`Delete ${name} from ${scope}?`)) e.preventDefault(); }}>
      <input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} />
      <input type="hidden" name="scope" value={scope} /><input type="hidden" name="name" value={name} />
      <button className="quiet danger" disabled={pending}>Delete</button></form>
    <Message r={r} />
  </>);
}

export function Redeploy({ org, project, env }: { org: string; project: string; env: string }) {
  const [r, action, pending] = useActionState(redeployEnv, null);
  return (<>
    <form action={action} className="inline" onSubmit={(e) => { if (env === "prod" && !confirm("Redeploy production now?")) e.preventDefault(); }}>
      <input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} /><input type="hidden" name="env" value={env} />
      <button className="small" disabled={pending}>{pending ? "Starting…" : "Redeploy"}</button></form>
    <Message r={r} />
  </>);
}

export function Destroy({ org, project, env }: { org: string; project: string; env: string }) {
  const [r, action, pending] = useActionState(destroyPreview, null);
  return (<>
    <form action={action} className="inline" onSubmit={(e) => { if (!confirm(`Remove preview ${env}, its containers and database?`)) e.preventDefault(); }}>
      <input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} /><input type="hidden" name="env" value={env} />
      <button className="quiet danger" disabled={pending}>Remove</button></form>
    <Message r={r} />
  </>);
}

export function PreviewAccess({ org, project, current, orgName }: { org: string; project: string; current: string; orgName: string }) {
  const [r, action, pending] = useActionState(savePreviewAccess, null);
  return (<>
    <form className="stack" action={action}>
      <input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} />
      <label className={`choice${current === "members" ? " on" : ""}`}><input type="radio" name="access" value="members" defaultChecked={current === "members"} />
        <span><b>Members of {orgName}</b><br /><span className="hint">People sign in with GitHub. Anyone you add to the organization can open previews;
          remove them and they lose access within an hour.</span></span></label>
      <label className={`choice${current === "password" ? " on" : ""}`}><input type="radio" name="access" value="password" defaultChecked={current === "password"} />
        <span><b>Shared password</b><br /><span className="hint">The server&apos;s single preview password, for people outside the organization.</span></span></label>
      <button className="small" disabled={pending}>Save</button>
    </form>
    <Message r={r} />
  </>);
}

export function RemoveProject({ org, project, app }: { org: string; project: string; app: string }) {
  const [typed, setTyped] = useState("");
  return (
    <form action={removeProject} className="row">
      <input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} />
      <label>Type <b>{app}</b> to confirm<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
      <button className="danger-solid small" disabled={typed !== app}>Remove project</button>
    </form>);
}
