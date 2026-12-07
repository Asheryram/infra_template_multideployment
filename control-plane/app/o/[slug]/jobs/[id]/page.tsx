import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/auth";
import { q } from "@/lib/db";
import { orgFor } from "@/lib/orgs";
import { Refresh } from "./refresh";

export const dynamic = "force-dynamic";

const when = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 19).replace("T", " ") : "—");

/** One job: what was asked, by whom, and the server's output (already stripped of secrets by the agent). */
export default async function JobPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [j] = await q<{ id: string; action: string; env: string; tag: string; status: string; output: string; url: string;
    requested_by: string; created_at: Date; claimed_at: Date | null; finished_at: Date | null; app: string; project_id: string }>(
    `SELECT j.id, j.action, j.env, j.tag, j.status, j.output, j.url, j.requested_by, j.created_at, j.claimed_at, j.finished_at,
            p.app, p.id AS project_id
       FROM jobs j JOIN projects p ON p.id = j.project_id WHERE j.id = $1 AND p.org_id = $2`, [id, org.id]);
  if (!j) notFound();
  const done = j.status === "succeeded" || j.status === "failed";
  return (
    <>
      <p><Link href={`/o/${org.slug}/projects/${j.project_id}`}>← {j.app}</Link></p>
      <h1>{j.action === "sync-vars" ? "Variables → server" : j.action === "db" ? `Database: ${j.env}` : `${j.action} ${j.env}`} <span className={`pill ${j.status === "failed" ? "bad" : j.status === "succeeded" ? "good" : ""}`}>{j.status}</span></h1>
      <p className="lead">{j.app}{j.tag && <> · <code>{j.tag}</code></>} · requested by {j.requested_by || "—"}
        {j.url && <> · <a href={j.url}>open</a></>}</p>
      <section>
        <table className="cards"><tbody>
          <tr><td data-label="Queued">{when(j.created_at)}</td></tr>
          <tr><td data-label="Started">{when(j.claimed_at)}</td></tr>
          <tr><td data-label="Finished">{when(j.finished_at)}</td></tr>
        </tbody></table>
        {!done && <Refresh />}
        <h3>Server output</h3>
        <pre className="log">{j.output || (j.status === "queued" ? "Waiting for the server's agent to pick this up…" : "No output yet.")}</pre>
      </section>
    </>
  );
}
