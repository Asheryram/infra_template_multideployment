"use client";
import { startTransition, useActionState, useMemo, useRef, useState } from "react";
import { seal } from "@/lib/client/seal";
import { parsePaste } from "@/lib/env-paste";
import { destroyPreview, redeployEnv, removeProject, removeVariable, saveRegistry, saveVariable, saveVariables, type Result } from "../../actions";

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

type Props = { org: string; project: string; pubkey: string | null; keyId: string | null; isAdmin: boolean; services: string[]; previews?: string[] };

/** Add or replace a variable. A secret is encrypted HERE, in the browser, to the server's public key: the plaintext is
 *  never sent anywhere. Plain variables are sent as they are. */
export function VariableForm({ org, project, pubkey, keyId, isAdmin, services, previews = [] }: Props) {
  const [r, action, pending] = useActionState(saveVariable, null);
  const [secret, setSecret] = useState(true);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const envs = ENVS.filter((e) => isAdmin || !e.admin);
  const [target, setTarget] = useState("preview");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLocal(null);
    const f = new FormData(e.currentTarget);
    const value = String(f.get("value") ?? "");
    f.delete("value");                                   // never sent for a secret
    if (String(f.get("env")) === "pr") {
      const n = String(f.get("pr") ?? "").replace(/^#/, "").trim();
      if (!/^[1-9][0-9]{0,6}$/.test(n)) return setLocal("Enter the pull request number, e.g. 12.");
      f.set("env", `pr-${n}`);
    }
    f.delete("pr");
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
      <label>Environment<select name="env" value={target} onChange={(e) => setTarget(e.target.value)}>
        {envs.map((e) => <option key={e.v} value={e.v}>{e.label}</option>)}
        <optgroup label="One pull request only">
          {previews.map((e) => <option key={e} value={e}>Pull request #{e.slice(3)} only</option>)}
          <option value="pr">Another pull request…</option>
        </optgroup></select></label>
      {target === "pr" && <label>Pull request number<input name="pr" inputMode="numeric" placeholder="12" required pattern="#?[1-9][0-9]{0,6}" /></label>}
      {services.length > 1 && (
        <label>Service<select name="service" defaultValue=""><option value="">all services</option>
          {services.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>)}
      <label className="check"><input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Secret</label>
      <button disabled={pending || busy}>{busy ? "Encrypting…" : pending ? "Saving…" : "Save"}</button>
    </form>
    <p className="hint">{secret
      ? "Secrets are encrypted in your browser for this project's server only. Nobody can read them back here, not even admins: to change one, save it again."
      : "Plain variables are visible to everyone in the organization. Use a secret for passwords, tokens and keys."}
      {target.startsWith("pr") && " A pull request's own value overrides the Previews one for that pull request only, and is removed when its preview is."}
      {!isAdmin && " Production and all-environment variables need the admin role."}</p>
    {local && <p className="error" role="alert">{local}</p>}
    <Message r={r} />
  </>);
}

/** Several variables at once: the lines of a .env file. Nothing is sent until "Save": the secrets among them are
 *  encrypted here first, like one at a time, and all of them are saved together or none. */
export function PasteVariables({ org, project, pubkey, keyId, isAdmin, previews = [], services = [] }: Omit<Props, "services"> & { services?: string[] }) {
  const [r, action, pending] = useActionState(saveVariables, null);
  const [text, setText] = useState("");
  const [target, setTarget] = useState("preview");
  const [pr, setPr] = useState("");
  const [service, setService] = useState("");
  const [flip, setFlip] = useState<Record<string, boolean>>({});   // the person's own choice of secret or not, by name
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  const envs = ENVS.filter((e) => isAdmin || !e.admin);
  const parsed = useMemo(() => parsePaste(text), [text]);
  const vars = parsed.vars.map((v) => ({ ...v, secret: flip[v.name] ?? v.secret }));

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLocal(null);
    let env = target;
    if (target === "pr") {
      const n = pr.replace(/^#/, "").trim();
      if (!/^[1-9][0-9]{0,6}$/.test(n)) return setLocal("Enter the pull request number, e.g. 12.");
      env = `pr-${n}`;
    }
    if (service) env += `.${service}`;
    if (parsed.problems.length || !vars.length) return;
    const items = [];
    if (vars.some((v) => v.secret) && (!pubkey || !keyId)) return setLocal("The server hasn't published its encryption key yet. Update its agent, then reload.");
    setBusy(true);
    try {
      for (const v of vars) {
        items.push(v.secret ? { name: v.name, secret: true, sealed: await seal(pubkey!, v.value, `${project}/${env}/${v.name}`), keyId }
                            : { name: v.name, secret: false, value: v.value });
      }
    } catch {
      setBusy(false);
      return setLocal("This browser couldn't encrypt the values (it needs a secure https page).");
    }
    setBusy(false);
    const f = new FormData();
    f.set("org", org); f.set("project", project); f.set("env", env); f.set("items", JSON.stringify(items));
    startTransition(() => action(f));
    setText(""); setFlip({});
  }

  return (<>
    <form className="paste" onSubmit={save}>
      <label>Variables, one per line
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={7} spellCheck={false} autoCapitalize="off" autoCorrect="off"
          autoComplete="off" placeholder={"JWT_SECRET=…\nSUPERADMIN_EMAIL=you@example.com\nDATAHUB_LIVE=false"} /></label>
      <div className="row">
        <label>Environment<select value={target} onChange={(e) => setTarget(e.target.value)}>
          {envs.map((e) => <option key={e.v} value={e.v}>{e.label}</option>)}
          <optgroup label="One pull request only">
            {previews.map((e) => <option key={e} value={e}>Pull request #{e.slice(3)} only</option>)}
            <option value="pr">Another pull request…</option>
          </optgroup></select></label>
        {target === "pr" && <label>Pull request number<input value={pr} onChange={(e) => setPr(e.target.value)} inputMode="numeric" placeholder="12" /></label>}
        {services.length > 1 && (
          <label>Service<select value={service} onChange={(e) => setService(e.target.value)}><option value="">all services</option>
            {services.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>)}
      </div>
      {vars.length > 0 && (
        <ul className="paste-list">
          {vars.map((v) => (
            <li key={v.name}>
              <code>{v.name}</code>
              <span className="paste-value">{v.secret ? `hidden, ${v.value.length} characters` : v.value === "" ? "(empty)" : v.value}</span>
              <label className="check"><input type="checkbox" checked={v.secret} onChange={(e) => setFlip({ ...flip, [v.name]: e.target.checked })} /> Secret</label>
            </li>))}
        </ul>)}
      {parsed.problems.map((p) => <p key={p} className="error">{p}</p>)}
      <button disabled={pending || busy || !vars.length || parsed.problems.length > 0}>
        {busy ? "Encrypting…" : pending ? "Saving…" : vars.length ? `Save ${vars.length} variable${vars.length === 1 ? "" : "s"}` : "Save"}</button>
    </form>
    <p className="hint">Paste the lines of a .env file. Names that look private (keys, tokens, passwords) are marked secret: check
      the list before saving. Secrets are encrypted in your browser for this project&apos;s server only. A name that already
      exists in this environment is replaced.</p>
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

export function RemoveProject({ org, project, app }: { org: string; project: string; app: string }) {
  const [typed, setTyped] = useState("");
  return (
    <form action={removeProject} className="row">
      <input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} />
      <label>Type <b>{app}</b> to confirm<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
      <button className="danger-solid small" disabled={typed !== app}>Remove project</button>
    </form>);
}

/** A file to paste, with a copy button. */
export function CopyBlock({ name, text }: { name: string; text: string }) {
  const [done, setDone] = useState(false);
  return (<div className="copyblock">
    <div className="copyblock-head"><code>{name}</code>
      <button type="button" className="small quiet-btn" onClick={async () => {
        try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* select it by hand */ }
      }}>{done ? "Copied" : "Copy"}</button></div>
    <pre>{text}</pre>
  </div>);
}

const REGISTRIES: [string, string][] = [["docker.io", "Docker Hub"], ["registry.gitlab.com", "GitLab"], ["ghcr.io", "GitHub (only if not from this repo)"]];

/** The login the server uses to pull this project's images from a private registry. The token is encrypted HERE to the
 *  server's key; nobody can read it back. */
export function RegistryForm({ org, project, pubkey, keyId, current }: {
  org: string; project: string; pubkey: string | null; keyId: string | null; current: { host: string; user: string } | null;
}) {
  const [r, action, pending] = useActionState(saveRegistry, null);
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<string | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setLocal(null);
    const f = new FormData(e.currentTarget), token = String(f.get("token") ?? "");
    f.delete("token");                                      // never sent as it is
    if (!pubkey || !keyId) return setLocal("The server hasn't published its encryption key yet. Update its agent, then reload.");
    if (!token || /\s/.test(token)) return setLocal("Paste the token or password, on one line.");
    setBusy(true);
    try { f.set("sealed", await seal(pubkey, token, `${project}/registry/token`)); f.set("key_id", keyId); }
    catch { setBusy(false); return setLocal("Couldn't encrypt it in this browser."); }
    setBusy(false);
    startTransition(() => action(f));
    e.currentTarget.reset();
  }
  return (<>
    {current && <p>Pulling from <code>{current.host}</code> as <code>{current.user}</code>.</p>}
    <form className="row" onSubmit={submit}>
      <input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} />
      <label>Registry<input name="host" list="registries" defaultValue={current?.host ?? "docker.io"} required autoCapitalize="none" spellCheck={false} /></label>
      <datalist id="registries">{REGISTRIES.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</datalist>
      <label>Username<input name="user" defaultValue={current?.user ?? ""} required autoCapitalize="none" spellCheck={false} /></label>
      <label>Access token<input name="token" type="password" autoComplete="new-password" placeholder="read-only token" required /></label>
      <button className="small" disabled={pending || busy}>{busy ? "Encrypting…" : current ? "Replace" : "Save"}</button>
    </form>
    {current && <form action={action} className="inline"><input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} />
      <input type="hidden" name="op" value="remove" /><button className="quiet danger" disabled={pending}>Remove the login</button></form>}
    {local && <p className="error">{local}</p>}
    <Message r={r} />
  </>);
}
