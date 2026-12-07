import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/auth";
import { q } from "@/lib/db";
import { CAN, Denied, atLeast, orgFor } from "@/lib/orgs";
import { listVars, liveEnvs, projectIn, roleForScope } from "@/lib/vars";
import { DeleteVariable, Destroy, Redeploy, VariableForm } from "./forms";
import { AgentTokens, GuestLinks, MembersAccess } from "../../access-forms";
import { listAgentTokens, listGroups, listGuestLinks, previewGroups } from "@/lib/access";
import { AutoCreate, EnvDatabases, PreviewDataForm, Rebuild } from "./db-forms";
import { lastInfo, previewData, roleFor } from "@/lib/databases";

export const dynamic = "force-dynamic";

const when = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 16).replace("T", " ") : "");
const SCOPE_LABEL: Record<string, string> = { common: "All environments", preview: "Previews", develop: "develop", staging: "staging", prod: "Production" };
const label = (scope: string) => { const [c, s] = scope.split("."); return SCOPE_LABEL[c] + (s ? ` · ${s}` : ""); };

export default async function ProjectPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);
  let p;
  try { p = await projectIn(org, id); } catch (e) { if (e instanceof Denied) notFound(); throw e; }
  const [vars, envs, infos, preview, groups, chosen, guests, tokens, jobs] = await Promise.all([
    listVars(p.id), liveEnvs(p.id), lastInfo(p.id), previewData(p.id),
    listGroups(org.id), previewGroups(p.id), listGuestLinks(p.id), listAgentTokens(p.id),
    q<{ id: string; action: string; env: string; status: string; requested_by: string; created_at: Date }>(
      "SELECT id, action, env, status, requested_by, created_at FROM jobs WHERE project_id = $1 ORDER BY created_at DESC LIMIT 15", [p.id]),
  ]);
  const canEditSome = atLeast(org.role, "maintainer"), isAdmin = atLeast(org.role, "admin");
  const stale = vars.filter((v) => v.secret && v.key_id !== p.enc_key_id);
  const pending = p.vars_version > p.vars_applied;
  const info = new Map(infos.map((i) => [i.env, i]));
  const dbIds = [...new Set(infos.flatMap((i) => i.result.databases.map((d) => d.id)))];
  const envNames = envs.map((e) => e.env);
  const pd = preview.find((x) => x.db_id === "") ?? preview[0] ?? null;
  const SRC: Record<string, string> = { empty: "empty databases", env: "a copy of", link: "a dump file from a link", url: "a copy of an external Postgres", upload: "an uploaded dump file" };

  return (
    <>
      <p><Link href={`/o/${org.slug}`}>← {org.name}</Link></p>
      <h1>{p.app}</h1>
      <p className="lead"><a href={`https://github.com/${p.repo}`}>{p.repo}</a> · server {p.server} · production branch <code>{p.prod_branch}</code></p>

      <h2>Environments</h2>
      <section>
        {envs.length === 0 ? <p className="muted">Nothing running yet. Open a pull request or push to {p.prod_branch}.</p> : (
          <table className="cards"><thead><tr><th>Environment</th><th>Image</th><th>Updated</th><th></th></tr></thead><tbody>
            {envs.map((e) => (
              <tr key={e.env}>
                <td data-label="Environment"><b>{e.url ? <a href={e.url}>{e.env}</a> : e.env}</b></td>
                <td data-label="Image"><code>{e.tag || "—"}</code></td>
                <td data-label="Updated">{when(e.at)}</td>
                <td data-label="">
                  {atLeast(org.role, e.env === "prod" ? "maintainer" : CAN.redeploy) && <Redeploy org={org.slug} project={p.id} env={e.env} />}
                  {e.env.startsWith("pr-") && atLeast(org.role, CAN.manageProjects) && <> <Destroy org={org.slug} project={p.id} env={e.env} /></>}
                </td>
              </tr>))}
          </tbody></table>)}
      </section>

      <h2>Who can open previews</h2>
      <section>
        {isAdmin ? (<>
          <MembersAccess org={org.slug} project={p.id} orgName={org.name} access={p.preview_access} members={p.preview_members}
            groups={groups.map((g) => ({ id: g.id, name: g.name, count: g.members.length }))} chosen={chosen} />
          {p.preview_access === "members" && (<>
            <h3>Guests: share links</h3>
            <p className="hint">For people outside {org.name}, e.g. a client. Anyone with the link gets in until it expires or you withdraw it.</p>
            <GuestLinks org={org.slug} project={p.id} envs={envNames.filter((e) => e.startsWith("pr-"))} links={guests} />
            <h3>Agents: access tokens</h3>
            <p className="hint">For coding agents, test runners and scripts. Sent as the <code>X-Preview-Token</code> header; the app never sees it.
              Revoked tokens stop working within a minute.</p>
            <AgentTokens org={org.slug} project={p.id} envs={envNames.filter((e) => e.startsWith("pr-"))} tokens={tokens}
              previewUrl={envs.find((e) => e.env.startsWith("pr-"))?.url ?? ""} />
          </>)}
        </>) : (<p>{p.preview_access === "password" ? "The server's shared preview password."
            : p.preview_members === "all" ? `Everyone in ${org.name}, signed in with GitHub.` : "Owners, admins and chosen groups."}</p>)}
      </section>

      <h2>Databases</h2>
      <section>
        {envs.length === 0 ? <p className="muted">Nothing running yet.</p> : (
          <table className="cards"><thead><tr><th>Environment</th><th>Databases</th></tr></thead><tbody>
            {envs.map((e) => {
              const i = info.get(e.env);
              const need = roleFor("create", e.env);
              return (
                <tr key={e.env}>
                  <td data-label="Environment"><b>{e.env}</b>{i && <><br /><span className="hint">checked {when(i.at)}</span></>}</td>
                  <td data-label="">
                    <EnvDatabases org={org.slug} project={p.id} env={e.env} dbs={i ? i.result.databases : null}
                      sources={envNames.filter((n) => !n.startsWith("pr-"))} canChange={!!need && atLeast(org.role, need)} canCopyProd={isAdmin} />
                  </td>
                </tr>);
            })}
          </tbody></table>)}
        <p className="hint">Changing a database redeploys that environment so the app picks it up. Production data is never wiped or overwritten from here.</p>

        <h3>Preview data</h3>
        <p>New previews start with <b>{pd ? `${SRC[pd.source]}${pd.source === "env" ? ` ${pd.from_env}` : ""}` : "empty databases"}</b>
          {pd?.status && <> · last build <Link href={`/o/${org.slug}/jobs/${pd.last_job}`} className={`status-${pd.status}`}>{pd.status}</Link>
            {pd.finished_at && ` ${when(pd.finished_at)}`}</>}
          {pd && (pd.scrub_sql || pd.check_sql) && <span className="muted"> · cleaned{pd.check_sql ? " and checked" : ""}</span>}</p>
        {pd && pd.source !== "empty" && pd.source !== "upload" && canEditSome && <Rebuild org={org.slug} project={p.id} db={pd.db_id} />}
        {canEditSome ? (
          <details className="panel"><summary>Change where preview data comes from</summary>
            <PreviewDataForm org={org.slug} project={p.id} pubkey={p.enc_pubkey} keyId={p.enc_key_id} dbIds={dbIds} envs={envNames}
              isAdmin={isAdmin} current={pd ? { source: pd.source, from_env: pd.from_env, scrub_sql: pd.scrub_sql, check_sql: pd.check_sql, no_scrub: pd.no_scrub } : null} />
          </details>) : <p className="muted">Maintainers choose where preview data comes from.</p>}

        <h3>Create databases automatically</h3>
        <p className="hint">On every deploy of these environments, a missing database is created: from the preview data above, or empty.
          Production databases are always created by hand.</p>
        {canEditSome ? <AutoCreate org={org.slug} project={p.id} current={p.auto_create.split(",").filter(Boolean)} />
          : <p>{p.auto_create || "none"}</p>}
      </section>

      <h2>Variables and secrets</h2>
      <section>
        {pending
          ? <p className="notice">Sending the latest changes to {p.server}… Reload in a few seconds. Then <b>redeploy</b> an environment to apply them.</p>
          : vars.length > 0 && <p className="hint">On the server. Redeploy an environment to apply recent changes.</p>}
        {!p.enc_key_id && <p className="notice">Server {p.server} hasn&apos;t published its encryption key yet, so secrets can&apos;t be saved. Update its agent.</p>}
        {stale.length > 0 && <p className="error">{stale.length} secret(s) were encrypted for an earlier key of {p.server} (it was reinstalled) and
          can&apos;t be delivered: save them again.</p>}
        {vars.length === 0 ? <p className="muted">No variables yet.</p> : (
          <table className="cards"><thead><tr><th>Name</th><th>Environment</th><th>Value</th><th>Changed</th><th></th></tr></thead><tbody>
            {vars.map((v) => (
              <tr key={v.scope + v.name}>
                <td data-label="Name"><code><b>{v.name}</b></code></td>
                <td data-label="Environment">{label(v.scope)}</td>
                <td data-label="Value">{v.secret
                  ? <span className={v.key_id !== p.enc_key_id ? "error" : "muted"}>{v.key_id !== p.enc_key_id ? "secret · re-enter" : "secret · hidden"}</span>
                  : <code className="wrap">{v.value}</code>}</td>
                <td data-label="Changed">{v.updated_by ?? "?"} · {when(v.updated_at)}</td>
                <td data-label="">{atLeast(org.role, roleForScope(v.scope)) && <DeleteVariable org={org.slug} project={p.id} scope={v.scope} name={v.name} />}</td>
              </tr>))}
          </tbody></table>)}
        {canEditSome
          ? (<><h3>Add or change a variable</h3>
              <VariableForm org={org.slug} project={p.id} pubkey={p.enc_pubkey} keyId={p.enc_key_id} isAdmin={isAdmin} services={[]} /></>)
          : <p className="muted">Maintainers manage variables.</p>}
        <p className="hint">Precedence, lowest first: the repo&apos;s <code>.infradeploy/env/</code> files, then All environments, then the
          environment&apos;s own value. Previews don&apos;t receive &quot;All environments&quot; values unless the server allows it, so prod secrets
          never reach code from a pull request.</p>
      </section>

      <h2>Recent activity</h2>
      <section>
        {jobs.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <table className="cards"><thead><tr><th>When</th><th>What</th><th>By</th><th>Status</th></tr></thead><tbody>
            {jobs.map((j) => (
              <tr key={j.id}>
                <td data-label="When"><Link href={`/o/${org.slug}/jobs/${j.id}`}>{when(j.created_at)}</Link></td>
                <td data-label="What">{j.action === "sync-vars" ? "variables → server" : j.action === "db" ? `database: ${j.env}` : `${j.action} ${j.env}`}</td>
                <td data-label="By">{j.requested_by || "—"}</td>
                <td data-label="Status" className={`status-${j.status}`}>{j.status}</td>
              </tr>))}
          </tbody></table>)}
      </section>
    </>
  );
}
