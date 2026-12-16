import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/auth";
import { atLeast, orgFor } from "@/lib/orgs";
import { failureLogs, latestLogs, logsRole } from "@/lib/logs";
import { liveEnvs, projectIn } from "@/lib/vars";
import { Refresh } from "../../../jobs/[id]/refresh";
import { Card, StatusBadge, ago, who } from "../../../../../ui";
import { AskLogs } from "./ask";
import { LogView } from "./view";

export const dynamic = "force-dynamic";

/** An environment's app output: the last lines its containers wrote, fetched from the server on request. */
export default async function LogsPage({ params, searchParams }: {
  params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ env?: string; service?: string }>;
}) {
  const [{ slug, id }, sp] = await Promise.all([params, searchParams]);
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);
  const p = await projectIn(org, id).catch(() => null);
  if (!p) notFound();
  const envs = (await liveEnvs(p.id)).map((e) => e.env).filter((e) => atLeast(org.role, logsRole(e)));
  const env = sp.env && envs.includes(sp.env) ? sp.env : envs[0];
  const failed = (await failureLogs(p.id)).filter((f) => atLeast(org.role, logsRole(f.env)));
  const failures = failed.length > 0 && (
    <Card title="Failed deploys">
      <ul className="list2">{failed.map((f) => (
        <li key={f.id} className="row2"><div className="row-main">
          <div className="row-title"><Link href={`/o/${org.slug}/jobs/${f.id}#app-output`}>{f.env}</Link>
            {f.tag && <span className="kv"> · <code>{f.tag.replace(/^sha-/, "").slice(0, 7)}</code></span>}</div>
          <div className="row-sub">failed {ago(f.finished_at)} · what the app printed is deleted {ago(f.app_logs_until)}</div>
        </div></li>))}</ul>
    </Card>);
  if (!env) return (<><Head org={org.slug} p={p} />{failures}<Card><p className="empty">Nothing is running that you can read the output of.</p></Card></>);
  const j = await latestLogs(p, env);
  const busy = j?.status === "queued" || j?.status === "running";
  const fresh = j && Date.now() - new Date(j.created_at).getTime() < 120_000;
  const oldAgent = j?.status === "failed" && /unknown action/.test(j.output);
  return (
    <>
      <Head org={org.slug} p={p} />
      <nav className="env-pills" aria-label="Environment">
        {envs.map((e) => <Link key={e} href={`?env=${e}`} className={e === env ? "on" : undefined} aria-current={e === env ? "page" : undefined}>{e}</Link>)}
      </nav>
      <Card title={`${env}: latest output`} action={busy ? <Refresh /> : undefined}>
        <AskLogs org={org.slug} project={p.id} env={env} auto={!fresh && !busy} lines={j?.params?.lines ?? 300} />
        {j && <p className="row-sub">Asked by {who(j.requested_by)} {ago(j.created_at)} <StatusBadge status={j.status} /></p>}
        {oldAgent
          ? <p className="error">{p.server}&apos;s agent is too old to send app output. On the server: <code>sudo infra-agent-update</code></p>
          : j?.status === "succeeded" && j.output ? <LogView output={j.output} initial={sp.service} />
          : <pre className="log">{j ? (j.output || (busy ? "Waiting for the server…" : "No output.")) : "Asking the server…"}</pre>}
        <p className="hint">The last lines each of the environment&apos;s containers wrote, one tab per service, newest at the bottom. Secrets are blanked on your
          server before the lines leave it. Only the newest request is kept; a failed deploy keeps its own copy for a few days.</p>
      </Card>
      {failures}
    </>
  );
}

function Head({ org, p }: { org: string; p: { id: string; app: string } }) {
  return (
    <div className="page-head">
      <Link href={`/o/${org}/projects/${p.id}`} className="back">← {p.app}</Link>
      <h1>Logs</h1>
    </div>
  );
}
