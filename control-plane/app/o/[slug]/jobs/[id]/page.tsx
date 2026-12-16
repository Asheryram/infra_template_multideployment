import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/auth";
import { q } from "@/lib/db";
import { atLeast, orgFor } from "@/lib/orgs";
import { logsRole } from "@/lib/logs";
import { Refresh } from "./refresh";
import { LogView } from "../../projects/[id]/logs/view";
import { Card, OpenLink, StatusBadge, ago, what, who } from "../../../../ui";

export const dynamic = "force-dynamic";

/** One job: what was asked, by whom, and the server's output (already stripped of secrets by the agent). */
export default async function JobPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [j] = await q<{ id: string; action: string; env: string; tag: string; status: string; output: string; url: string; params: { op?: string } | null;
    requested_by: string; created_at: Date; claimed_at: Date | null; finished_at: Date | null; app: string; project_id: string;
    app_logs: string | null; app_logs_until: Date | null }>(
    `SELECT j.id, j.action, j.env, j.tag, j.status, j.output, j.url, j.params, j.requested_by, j.created_at, j.claimed_at, j.finished_at,
            CASE WHEN j.app_logs_until > now() THEN j.app_logs END AS app_logs, j.app_logs_until,
            p.app, p.id AS project_id
       FROM jobs j JOIN projects p ON p.id = j.project_id WHERE j.id = $1 AND p.org_id = $2`, [id, org.id]);
  if (!j) notFound();
  if (j.action === "logs" && !atLeast(org.role, logsRole(j.env))) notFound();   // app output: same rule as the Logs page
  const done = j.status === "succeeded" || j.status === "failed";
  const took = j.claimed_at && j.finished_at ? Math.max(1, Math.round((new Date(j.finished_at).getTime() - new Date(j.claimed_at).getTime()) / 1000)) : null;
  return (
    <>
      <div className="page-head">
        <Link href={`/o/${org.slug}/projects/${j.project_id}?tab=activity`} className="back">← {j.app}</Link>
        <h1>{what(j).replace(/^./, (c) => c.toUpperCase())} <StatusBadge status={j.status} /></h1>
        <p>{who(j.requested_by)} · {ago(j.created_at)}{took ? ` · took ${took < 120 ? `${took}s` : `${Math.round(took / 60)} min`}` : ""}
          {j.tag && <> · <code>{j.tag.replace(/^sha-/, "").slice(0, 7)}</code></>}
          {j.url && <> · <OpenLink url={j.url} /></>}</p>
      </div>
      <Card title="Server output" action={!done ? <Refresh /> : undefined}>
        <pre className="log">{j.output || (j.status === "queued" ? "Waiting for the server's agent to pick this up…" : "No output yet.")}</pre>
      </Card>
      {j.app_logs && atLeast(org.role, logsRole(j.env)) && (
        <section id="app-output"><Card title="What the app printed when it failed">
          <LogView output={j.app_logs} />
          <p className="hint">The last lines of each container, read by your server as the deploy failed, with secrets blanked. Deleted
            {" "}{ago(j.app_logs_until)}.</p>
        </Card></section>)}
    </>
  );
}
