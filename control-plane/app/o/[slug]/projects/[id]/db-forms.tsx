"use client";
import { startTransition, useActionState, useState } from "react";
import { upload } from "@vercel/blob/client";
import { seal, sealFile } from "@/lib/client/seal";
import { approveCleaningSql, databaseAction, rebuildPreview, saveAutoCreate, savePreviewData, type Result } from "../../actions";
import { ago } from "../../../../ui";

function Message({ r }: { r: Result }) {
  if (r?.error) return <p className="error" role="alert">{r.error}</p>;
  if (r?.message) return <p className="ok" role="status">{r.message}</p>;
  return null;
}
const Hidden = ({ v }: { v: Record<string, string> }) => <>{Object.entries(v).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}</>;

type Db = { id: string; name: string; created: boolean; exists: boolean; wiped: boolean; size: string; origin?: string; origin_at?: string; frozen?: string };

/** "started from the preview data, 2 d ago": where a database's data came from when it was made, as the server recorded
 *  it. Not what's in it now: the app writes to it from then on. */
function originLabel(d: Db) {
  if (!d.origin) return null;
  const what = d.origin === "preview-data" ? "started from the preview data" : d.origin === "empty" ? "started as a new, empty database"
    : d.origin.startsWith("env:") ? `started as a copy of ${d.origin.slice(4)}` : `started from ${d.origin}`;
  return d.origin_at ? `${what}, ${ago(d.origin_at)}` : what;
}

/** Look at, create, wipe or refill one environment's databases. Each button starts a job and opens its live log. */
export function EnvDatabases({ org, project, env, dbs, sources, canChange, previewDataAt }: {
  org: string; project: string; env: string; dbs: Db[] | null; sources: string[]; canChange: boolean;
  /** when the preview data was last rebuilt (ISO), to tell a preview whose copy is older */
  previewDataAt?: string | null;
}) {
  const [r, action, pending] = useActionState(databaseAction, null);
  const [confirmOp, setConfirm] = useState<"" | "wipe" | "reset">("");
  const base = { org, project, env };
  const missing = dbs?.some((d) => !d.created) ?? false, created = dbs?.some((d) => d.created) ?? false;
  const preview = env.startsWith("pr-");
  // the one-click copy: between non-production environments only, never into a preview (they're reset instead) and
  // never from production (its data reaches other environments only through Preview data, cleaned)
  const from = preview ? [] : sources.filter((s) => s !== env && s !== "prod" && !s.startsWith("pr-"));
  return (<div className="dbenv">
    {dbs === null ? <p className="muted">Not checked yet.</p> : dbs.length === 0
      ? <p className="muted">This app declares no databases in <code>.infradeploy/infra.yml</code>.</p>
      : <ul className="plain">{dbs.map((d) => (
          <li key={d.id}><code>{d.id}</code> · {d.created ? (d.exists ? <span className="ok">ready, {d.size}</span> : <span className="error">missing in Postgres</span>)
            : d.wiped ? <span className="muted">wiped</span> : <span className="muted">not created</span>}
            {d.created && originLabel(d) && <span className="kv"> · {originLabel(d)}</span>}
            {d.frozen && <> <span className={`badge2 ${d.frozen.startsWith("closed") ? "bad" : "busy"}`}
              title="The preview size limit: Reset or Wipe brings it back under, and it's lifted within two minutes">
              {d.frozen.startsWith("closed") ? "no connections" : "read-only"}: {d.frozen.split(" ").slice(1).join(" ")}</span></>}
            {preview && d.created && d.origin === "preview-data" && d.origin_at && previewDataAt && new Date(previewDataAt) > new Date(d.origin_at)
              && <> <span className="badge2 busy">older than the preview data</span></>}</li>))}</ul>}
    <div className="actions">
      <form action={action} className="inline"><Hidden v={{ ...base, op: "info" }} /><button className="small quiet-btn" disabled={pending}>Check</button></form>
      {canChange && missing && (
        <form action={action} className="inline"><Hidden v={{ ...base, op: "create" }} /><button className="small" disabled={pending}>Create</button></form>)}
      {canChange && env !== "prod" && from.length > 0 && (
        <form action={action} className="inline copy"
          onSubmit={(e) => { if (!confirm(`Replace ${env}'s data with a copy of the chosen environment?`)) e.preventDefault(); }}>
          <Hidden v={{ ...base, op: "seed" }} />
          <select name="from" aria-label="Copy data from">{from.map((s) => <option key={s} value={s}>copy from {s}</option>)}</select>
          <button className="small" disabled={pending}>Copy</button></form>)}
      {canChange && preview && created && !confirmOp && <button className="small quiet-btn" onClick={() => setConfirm("reset")}>Reset to preview data…</button>}
      {canChange && env !== "prod" && created && !confirmOp && <button className="small quiet danger" onClick={() => setConfirm("wipe")}>Wipe…</button>}
    </div>
    {confirmOp && (
      <form action={action} className="row"><Hidden v={{ ...base, op: confirmOp }} />
        <label>{confirmOp === "reset" ? <>Type <b>{env}</b> to replace its data with a fresh copy of the preview data</>
          : <>Type <b>{env}</b> to delete its data</>}<input name="confirm" autoComplete="off" required /></label>
        <button className="danger-solid small" disabled={pending}>{confirmOp === "reset" ? "Reset data" : "Wipe data"}</button>
        <button type="button" className="quiet" onClick={() => setConfirm("")}>Cancel</button></form>)}
    <Message r={r} />
  </div>);
}

type Source = "empty" | "env" | "link" | "url" | "upload";
const SOURCES: { v: Source; label: string; hint: string }[] = [
  { v: "empty", label: "Empty", hint: "Every preview starts with an empty database; your migrations create the tables." },
  { v: "env", label: "Copy of an environment", hint: "A fresh copy of another environment's data, taken when you press Build." },
  { v: "link", label: "Link to a dump file", hint: "An https link to a pg_dump file or .sql (gzipped is fine). The server downloads it itself." },
  { v: "url", label: "Postgres connection string", hint: "e.g. a Neon database. The server dumps it directly." },
  { v: "upload", label: "Upload a dump file", hint: "Encrypted on this device before it's uploaded; deleted once the server has it." },
];

/** Where new previews' data comes from. Links and connection strings are sealed in the browser to the server's key; uploads
 *  are encrypted here, chunk by chunk, before they leave the device. */
export function PreviewDataForm({ org, project, pubkey, keyId, dbIds, envs, isAdmin, current, repoSql = [] }: {
  org: string; project: string; pubkey: string | null; keyId: string | null; dbIds: string[]; envs: string[]; isAdmin: boolean;
  /** databases whose cleaning SQL comes from the repo (approved), with the file it comes from */
  repoSql?: { db: string; file: string }[];
  current: { source: Source; from_env: string | null; scrub_sql: string; check_sql: string; no_scrub: boolean } | null;
}) {
  const [r, action, pending] = useActionState(savePreviewData, null);
  const [source, setSource] = useState<Source>(current?.source ?? "empty");
  const [busy, setBusy] = useState<string | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  const sources = envs.filter((e) => !e.startsWith("pr-") && (e !== "prod" || isAdmin));
  const live = source === "env" || source === "url";
  const [db, setDb] = useState(dbIds.length > 1 ? dbIds[0] : "");
  const fromRepo = repoSql.find((x) => x.db === db) ?? (db === "" && repoSql.length === 1 ? repoSql[0] : null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLocal(null);
    const f = new FormData(e.currentTarget);
    const db = String(f.get("db") ?? "");
    try {
      if (source === "link" || source === "url") {
        const v = String(f.get("secret_value") ?? "").trim();
        f.delete("secret_value");
        if (source === "link" && !/^https:\/\/\S+$/.test(v)) return setLocal("Give an https:// link.");
        if (source === "url" && !/^postgres(ql)?:\/\/\S+$/.test(v)) return setLocal("Give a postgres:// connection string.");
        if (!pubkey || !keyId) return setLocal("The server hasn't published its encryption key yet. Update its agent, then reload.");
        setBusy("Encrypting…");
        f.set("sealed", await seal(pubkey, v, `${project}/template/${db || "-"}`));
        f.set("key_id", keyId);
      }
      if (source === "upload") {
        const file = f.get("file");
        f.delete("file");
        if (!(file instanceof File) || !file.size) return setLocal("Choose a dump file.");
        if (!pubkey || !keyId) return setLocal("The server hasn't published its encryption key yet. Update its agent, then reload.");
        const id = crypto.randomUUID();
        const sealed = await sealFile(pubkey, file, `${project}/upload/${id}`,
          (done) => setBusy(`Encrypting… ${Math.round((done / file.size) * 100)}%`));
        const b = await upload(`uploads/${project}/${id}.enc`, sealed, {
          access: "public", handleUploadUrl: "/api/uploads", clientPayload: JSON.stringify({ org }),
          contentType: "application/octet-stream", multipart: sealed.size > 50 * 1024 * 1024,
          onUploadProgress: (p) => setBusy(`Uploading… ${Math.round(p.percentage)}%`),
        });
        f.set("upload_url", b.url);
        f.set("upload_id", id);
        f.set("key_id", keyId);
      }
    } catch (err) {
      setBusy(null);
      return setLocal(`Couldn't prepare the data: ${(err as Error).message || "unknown error"}`);
    }
    setBusy(null);
    startTransition(() => action(f));
  }

  return (<>
    <form className="stack" onSubmit={submit}>
      <input type="hidden" name="org" value={org} /><input type="hidden" name="project" value={project} />
      <input type="hidden" name="source" value={source} />
      {dbIds.length > 1 && <label>Database<select name="db" value={db} onChange={(e) => setDb(e.target.value)}>{dbIds.map((d) => <option key={d} value={d}>{d}</option>)}</select></label>}
      <fieldset className="choices"><legend>New previews start with</legend>
        {SOURCES.map((s) => (
          <label key={s.v} className={`choice${source === s.v ? " on" : ""}`}>
            <input type="radio" name="_source" checked={source === s.v} onChange={() => setSource(s.v)} />
            <span><b>{s.label}</b><br /><span className="hint">{s.hint}</span></span></label>))}
      </fieldset>
      {source === "env" && <label>Environment<select name="from" defaultValue={current?.from_env ?? sources[0]}>
        {sources.map((s) => <option key={s} value={s}>{s}{s === "prod" ? " (real data: clean-up SQL required)" : ""}</option>)}</select></label>}
      {source === "link" && <label>Link<input name="secret_value" type="url" inputMode="url" placeholder="https://…/dump.sql.gz" required autoComplete="off" /></label>}
      {source === "url" && <label>Connection string<input name="secret_value" type="password" placeholder="postgres://user:password@host/db" required autoComplete="off" /></label>}
      {source === "upload" && <label>Dump file (.dump, .sql, .gz)<input name="file" type="file" required /></label>}
      {(source === "link" || source === "url") && <p className="hint">Encrypted on this device for your server only; nobody can read it back here.</p>}
      {source !== "empty" && fromRepo && <p className="hint">Clean-up and check SQL come from <code>{fromRepo.file}</code> in the repo,
        as approved below.</p>}
      {source !== "empty" && !fromRepo && (<>
        <label>Clean-up SQL <span className="muted">(runs before previews can use the data)</span>
          <textarea name="scrub" rows={4} defaultValue={current?.scrub_sql} placeholder={"UPDATE users SET email = 'user' || id || '@example.test', password_hash = '';"} spellCheck={false} /></label>
        <label>Check SQL <span className="muted">(must return no rows, or the build is refused)</span>
          <textarea name="check" rows={2} defaultValue={current?.check_sql} placeholder={"SELECT email FROM users WHERE email NOT LIKE '%@example.test';"} spellCheck={false} /></label>
        {live && <label className="check"><input type="checkbox" name="no_scrub" value="1" defaultChecked={current?.no_scrub} /> This source holds no real people&apos;s data</label>}
      </>)}
      <button disabled={pending || !!busy}>{busy ?? (pending ? "Saving…" : source === "empty" ? "Save" : "Save and build")}</button>
    </form>
    {local && <p className="error" role="alert">{local}</p>}
    <Message r={r} />
  </>);
}

export function ApproveSql({ org, project, db, hash }: { org: string; project: string; db: string; hash: string }) {
  const [r, action, pending] = useActionState(approveCleaningSql, null);
  return (<><form action={action} className="inline"><Hidden v={{ org, project, db, hash }} />
    <button className="small" disabled={pending}>{pending ? "Approving…" : "Approve this version"}</button></form><Message r={r} /></>);
}

export function Rebuild({ org, project, db }: { org: string; project: string; db: string }) {
  const [r, action, pending] = useActionState(rebuildPreview, null);
  return (<><form action={action} className="inline"><Hidden v={{ org, project, db }} />
    <button className="small" disabled={pending}>{pending ? "Starting…" : "Build again now"}</button></form><Message r={r} /></>);
}

export function AutoCreate({ org, project, current }: { org: string; project: string; current: string[] }) {
  const [r, action, pending] = useActionState(saveAutoCreate, null);
  return (<>
    <form className="row" action={action}><Hidden v={{ org, project }} />
      {(["preview", "develop", "staging"] as const).map((c) => (
        <label key={c} className="check"><input type="checkbox" name="auto" value={c} defaultChecked={current.includes(c)} /> {c === "preview" ? "previews" : c}</label>))}
      <button className="small" disabled={pending}>Save</button></form>
    <Message r={r} />
  </>);
}
