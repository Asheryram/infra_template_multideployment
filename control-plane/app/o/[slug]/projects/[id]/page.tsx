import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/auth";
import { q } from "@/lib/db";
import { CAN, Denied, atLeast, orgFor } from "@/lib/orgs";
import { listVars, liveEnvs, projectIn, roleForScope } from "@/lib/vars";
import { lastInfo, previewData, roleFor } from "@/lib/databases";
import { listAgentTokens, listGroups, listGuestLinks, previewGroups } from "@/lib/access";
import { logsRole } from "@/lib/logs";
import { CopyBlock, DeleteVariable, Destroy, PasteVariables, RegistryForm, Redeploy, RemoveProject, VariableForm } from "./forms";
import { AGENTS_MD, INFRA_YML, WORKFLOW_YML, cpUrl, fill } from "@/lib/starter";
import { ApproveSql, AutoCreate, EnvDatabases, PreviewDataForm, Rebuild } from "./db-forms";
import { governing, related, repoSql, sqlBranch } from "@/lib/repo-sql";
import { AgentTokens, GuestLinks, MembersAccess, PublicPreviews, SignInLock } from "../../access-forms";
import { EditTracking } from "../../forms";
import { AddPanel, Badge, Card, List, OpenLink, Row, StatusBadge, Tabs, ago, what, who } from "../../../../ui";

export const dynamic = "force-dynamic";

const SCOPE_LABEL: Record<string, string> = { common: "All environments", preview: "Previews", develop: "develop", staging: "staging", prod: "Production" };
const scopeLabel = (scope: string) => { const [c, s] = scope.split("."); return (SCOPE_LABEL[c] ?? `Pull request #${c.slice(3)} only`) + (s ? ` · ${s}` : ""); };
/** What a project deploys, in one sentence. */
const tracks = (p: { prod_branch: string; staging_branch: string; develop_branch: string; previews: boolean }) => {
  const parts = [p.prod_branch && `production from ${p.prod_branch}`, p.staging_branch && `staging from ${p.staging_branch}`,
    p.develop_branch && `develop from ${p.develop_branch}`, p.previews && "a preview for every pull request"].filter(Boolean) as string[];
  if (!parts.length) return "Nothing is tracked.";
  const s = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return s[0].toUpperCase() + s.slice(1) + ".";
};
const SRC: Record<string, string> = { empty: "empty databases", env: "a copy of", link: "a dump file from a link", url: "a copy of an external Postgres", upload: "an uploaded dump file" };

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ tab?: string }>;
}) {
  const [{ slug, id }, { tab: rawTab }] = await Promise.all([params, searchParams]);
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);
  let p;
  try { p = await projectIn(org, id); } catch (e) { if (e instanceof Denied) notFound(); throw e; }
  const tab = ["environments", "variables", "databases", "access", "activity", "setup", "settings"].includes(rawTab ?? "") ? rawTab! : "environments";
  const base = `/o/${org.slug}/projects/${p.id}`;
  const isAdmin = atLeast(org.role, "admin"), canEdit = atLeast(org.role, "maintainer");
  const [envs, vars] = await Promise.all([liveEnvs(p.id), listVars(p.id)]);
  const envNames = envs.map((e) => e.env), previews = envNames.filter((e) => e.startsWith("pr-"));
  // the project's services, from the addresses its last deploys reported ("api=https://… web=https://…")
  const services = [...new Set((await q<{ urls: string }>(
    `SELECT urls FROM jobs WHERE project_id = $1 AND status = 'succeeded' AND action IN ('deploy', 'redeploy') AND urls <> ''
      ORDER BY finished_at DESC LIMIT 5`, [p.id])).flatMap((j) => j.urls.split(/\s+/).map((w) => w.split("=")[0]))
    .filter((s) => /^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/.test(s)))].sort();

  return (
    <>
      <div className="page-head">
        <Link href={`/o/${org.slug}`} className="back">← {org.name}</Link>
        <h1>{p.app}</h1>
        <p><a href={`https://github.com/${p.repo}`}>{p.repo}</a> on {p.server}. {tracks(p)}</p>
      </div>
      <Tabs base={base} current={tab} tabs={[["environments", "Environments", envs.length], ["variables", "Variables", vars.length],
        ["databases", "Databases"], ["access", "Access"], ["activity", "Activity"], ["setup", "Setup"], ["settings", "Settings"]]} />

      {tab === "environments" && (
        <Card title="Running now">
          <List empty={<>Nothing running yet. {p.previews ? "Open a pull request" : ""}{p.previews && p.prod_branch ? " or " : ""}{p.prod_branch ? <>push to <code>{p.prod_branch}</code></> : ""}.
            {" "}First time? <Link href={`${base}?tab=setup`}>Set up the repository</Link>.</>}>
            {envs.map((e) => (
              <Row key={e.env}
                title={e.env}
                badge={<Badge tone={e.env === "prod" ? "good" : "info"}>{e.env === "prod" ? "production" : e.env.startsWith("pr-") ? "preview" : e.env}</Badge>}
                sub={<>{e.url && <><OpenLink url={e.url} /><br /></>}{e.tag ? <code>{e.tag.replace(/^sha-/, "").slice(0, 7)}</code> : "same image"} · updated {ago(e.at)}</>}
                right={<>
                  {atLeast(org.role, e.env === "prod" ? "maintainer" : CAN.redeploy) && <Redeploy org={org.slug} project={p.id} env={e.env} />}
                  {e.env.startsWith("pr-") && atLeast(org.role, CAN.manageProjects) && <Destroy org={org.slug} project={p.id} env={e.env} />}
                  {atLeast(org.role, logsRole(e.env)) && <a className="logs-link" href={`/o/${org.slug}/projects/${p.id}/logs?env=${e.env}`}>Logs</a>}
                </>} />))}
          </List>
        </Card>)}

      {tab === "variables" && <VariablesTab org={org} p={p} vars={vars} canEdit={canEdit} isAdmin={isAdmin} previews={previews} services={services} />}
      {tab === "databases" && <DatabasesTab org={org} p={p} envs={envs} envNames={envNames} canEdit={canEdit} isAdmin={isAdmin} />}
      {tab === "access" && <AccessTab org={org} p={p} envs={envs} previews={previews} isAdmin={isAdmin} />}
      {tab === "activity" && <ActivityTab org={org} p={p} />}
      {tab === "setup" && <SetupTab org={org} p={p} />}
      {tab === "settings" && (<>
        <Card title="What deploys">
          {isAdmin ? <EditTracking org={org.slug} project={p.id} t={p} />
            : <><p>{tracks(p)}</p><p className="row-sub">Admins change this.</p></>}
        </Card>
        <Card title="Private registry">
          <p className="row-sub">Only for images in a private registry other than this repository&apos;s own GitHub packages (those need
            nothing). Use a read-only token: Docker Hub → Account settings → Personal access tokens, read-only.
            It&apos;s encrypted in your browser for {p.server} alone.</p>
          {isAdmin ? <RegistryForm org={org.slug} project={p.id} pubkey={p.enc_pubkey} keyId={p.enc_key_id}
              current={p.registry_host && p.registry_user ? { host: p.registry_host, user: p.registry_user } : null} />
            : <p>{p.registry_host ? <>Pulling from <code>{p.registry_host}</code> as <code>{p.registry_user}</code>.</> : "None."} <span className="kv">Admins change this.</span></p>}
        </Card>
        {canEdit && <Card title="Remove project">
          <p className="row-sub">Stops deploys from {p.repo}. Environments already running on {p.server} keep running.</p>
          <RemoveProject org={org.slug} project={p.id} app={p.app} /></Card>}
      </>)}
    </>
  );
}

type P = Awaited<ReturnType<typeof projectIn>>;
type O = Awaited<ReturnType<typeof orgFor>>;

async function VariablesTab({ org, p, vars, canEdit, isAdmin, previews, services }: { org: O; p: P; vars: Awaited<ReturnType<typeof listVars>>; canEdit: boolean; isAdmin: boolean; previews: string[]; services: string[] }) {
  const stale = vars.filter((v) => v.secret && v.key_id !== p.enc_key_id);
  const pending = p.vars_version > p.vars_applied;
  const scopes = [...new Set(vars.map((v) => v.scope))];
  return (<>
    {pending && <p className="notice">Sending the latest changes to {p.server}… Reload in a few seconds, then redeploy an environment to apply them.</p>}
    {!p.enc_key_id && <p className="notice">{p.server} hasn&apos;t published its encryption key yet, so secrets can&apos;t be saved. Update its agent.</p>}
    {stale.length > 0 && <p className="error">{stale.length} secret(s) were encrypted for an earlier key of {p.server}: save them again.</p>}
    {scopes.length === 0 && <Card><p className="empty">No variables yet.</p></Card>}
    {scopes.map((s) => (
      <Card key={s} title={scopeLabel(s)}>
        <List>{vars.filter((v) => v.scope === s).map((v) => (
          <Row key={v.name}
            title={<code>{v.name}</code>}
            badge={<>{v.secret && <Badge tone={v.key_id !== p.enc_key_id ? "bad" : "idle"}>{v.key_id !== p.enc_key_id ? "re-enter" : "secret"}</Badge>}
              {s.startsWith("pr-") && vars.some((o) => o.name === v.name && o.scope === s.replace(/^pr-\d+/, "preview")) && <Badge tone="busy">overrides Previews</Badge>}</>}
            sub={<>{v.secret ? "hidden" : <code className="wrap">{v.value}</code>} · {v.updated_by ?? "?"}, {ago(v.updated_at)}</>}
            right={atLeast(org.role, roleForScope(v.scope)) ? <DeleteVariable org={org.slug} project={p.id} scope={v.scope} name={v.name} /> : undefined} />))}
        </List>
      </Card>))}
    {canEdit ? (
      <Card><AddPanel label="Add or change a variable" open={vars.length === 0}>
        <VariableForm org={org.slug} project={p.id} pubkey={p.enc_pubkey} keyId={p.enc_key_id} isAdmin={isAdmin} services={services} previews={previews} />
      </AddPanel>
      <AddPanel label="Paste several at once">
        <PasteVariables org={org.slug} project={p.id} pubkey={p.enc_pubkey} keyId={p.enc_key_id} isAdmin={isAdmin} previews={previews} services={services} />
      </AddPanel>
        <p className="row-sub">Order, lowest first: the repo&apos;s <code>.infradeploy/env/</code>, All environments, the environment&apos;s own value,
          then one pull request&apos;s own value. Previews don&apos;t get All-environments values, so production secrets never reach code from a pull request.
          A pull request&apos;s own variables are removed when its preview is.</p></Card>)
      : <p className="empty">Maintainers manage variables.</p>}
  </>);
}

async function DatabasesTab({ org, p, envs, envNames, canEdit, isAdmin }: {
  org: O; p: P; envs: Awaited<ReturnType<typeof liveEnvs>>; envNames: string[]; canEdit: boolean; isAdmin: boolean;
}) {
  const [infos, preview, fromRepo] = await Promise.all([lastInfo(p.id), previewData(p.id), repoSql(p.id)]);
  const info = new Map(infos.map((i) => [i.env, i]));
  const dbIds = [...new Set(infos.flatMap((i) => i.result.databases.map((d) => d.id)))];
  const pd = preview.find((x) => x.db_id === "") ?? preview[0] ?? null;
  const used = pd ? governing(fromRepo, pd.db_id) : null;
  const branch = sqlBranch(p);
  return (<>
    <Card title="Preview data">
      <p>New previews start with <b>{pd ? `${SRC[pd.source]}${pd.source === "env" ? ` ${pd.from_env}` : ""}` : "empty databases"}</b>
        {pd && (used || pd.scrub_sql || pd.check_sql) && <span className="kv"> · cleaned{(used ? used.approved_check : pd.check_sql) ? " and checked" : ""}{used ? " by the repo's SQL" : ""}</span>}</p>
      {pd && related(fromRepo, pd.db_id)?.pending_hash && <p className="row-sub">New cleaning SQL from the repo waits for an admin (below).</p>}
      {pd?.status && <p className="row-sub">Last build <Link href={`/o/${org.slug}/jobs/${pd.last_job}`}><StatusBadge status={pd.status} /></Link> {ago(pd.finished_at)}</p>}
      {pd && pd.source !== "empty" && pd.source !== "upload" && canEdit && <Rebuild org={org.slug} project={p.id} db={pd.db_id} />}
      {canEdit && <AddPanel label="Change where preview data comes from">
        <PreviewDataForm org={org.slug} project={p.id} pubkey={p.enc_pubkey} keyId={p.enc_key_id} dbIds={dbIds} envs={envNames} isAdmin={isAdmin}
          current={pd ? { source: pd.source, from_env: pd.from_env, scrub_sql: pd.scrub_sql, check_sql: pd.check_sql, no_scrub: pd.no_scrub } : null}
          repoSql={fromRepo.filter((r) => governing(fromRepo, r.db_id)).map((r) => ({ db: r.db_id, file: r.scrub_file || r.check_file }))} />
      </AddPanel>}
    </Card>
    <Card title="Cleaning SQL from the repo">
      {fromRepo.length === 0
        ? <p className="hint">Keep the clean-up and check SQL in your repo so changes are reviewed: name the files in infra.yml
            (<code>scrub_file</code> and <code>check_file</code> under a database). Shiplet reads them only from {branch
              ? <>the <code>{branch}</code> branch</> : "the branch that feeds production"}, and uses a new version only once an admin
            approves it here. <Link href="/docs#cleaning-sql">How</Link></p>
        : <ul className="list2">{fromRepo.map((r) => (
          <li key={r.db_id} className="row2 stack-row"><div className="row-main">
            <div className="row-title"><code>{r.db_id}</code> <span className="kv">· {[r.scrub_file, r.check_file].filter(Boolean).join(", ") || "no files now"}</span></div>
            {r.approved_hash
              ? <div className="row-sub">In use: {r.approved_scrub || r.approved_check ? <>commit <code>{r.approved_commit?.slice(0, 12)}</code></> : "none (removed from the repo)"},
                  approved by {r.approved_by ?? "someone"} {ago(r.approved_at)}
                  {(r.approved_scrub || r.approved_check) && <details><summary>Read it</summary>
                    <pre>{r.approved_scrub || "-- no clean-up SQL"}</pre>{r.approved_check && <pre>{r.approved_check}</pre>}</details>}</div>
              : <div className="row-sub">Not in use yet: until it&apos;s approved, the dashboard&apos;s own SQL applies.</div>}
            {r.pending_hash && <div className="row-sub"><Badge tone="busy">waiting</Badge> {r.pending_scrub || r.pending_check
                ? <>New version from commit <code>{r.pending_commit?.slice(0, 12)}</code>, {ago(r.pending_at)}</>
                : <>Removed from infra.yml at commit <code>{r.pending_commit?.slice(0, 12)}</code>: approving stops using the repo&apos;s SQL</>}
              {(r.pending_scrub || r.pending_check) && <details open={isAdmin}><summary>Read it before approving</summary>
                <pre>{r.pending_scrub || "-- no clean-up SQL"}</pre>{r.pending_check && <pre>{r.pending_check}</pre>}</details>}
              {isAdmin ? <ApproveSql org={org.slug} project={p.id} db={r.db_id} hash={r.pending_hash} />
                : <span className="hint"> An admin approves it.</span>}</div>}
          </div></li>))}</ul>}
    </Card>
    <Card title="Per environment">
      {envs.length === 0 ? <p className="empty">Nothing running yet.</p> : (
        <ul className="list2">{envs.map((e) => {
          const i = info.get(e.env), need = roleFor("create", e.env);
          return (<li key={e.env} className="row2 stack-row">
            <div className="row-main"><div className="row-title">{e.env} {i && <span className="kv">· as of {ago(i.at)}</span>}</div>
              <EnvDatabases org={org.slug} project={p.id} env={e.env} dbs={i ? i.result.databases : null}
                sources={envNames.filter((n) => !n.startsWith("pr-"))} canChange={!!need && atLeast(org.role, need)}
                previewDataAt={pd?.status === "succeeded" && pd.finished_at ? new Date(pd.finished_at).toISOString() : null} /></div>
          </li>);
        })}</ul>)}
      <p className="row-sub">Changes redeploy that environment. Production data is never wiped, overwritten or copied from here:
        to give previews data shaped like production, use Preview data with clean-up SQL. A preview&apos;s Reset rebuilds it from that.</p>
    </Card>
    <Card title="Create databases automatically">
      <p className="row-sub">On deploy, a missing database is created from the preview data, or empty. Never for production.</p>
      {canEdit ? <AutoCreate org={org.slug} project={p.id} current={p.auto_create.split(",").filter(Boolean)} /> : <p>{p.auto_create || "none"}</p>}
    </Card>
  </>);
}

/** Getting a repository deploying: the steps (ticked off as they happen) and the files, filled in for this project. */
async function SetupTab({ org, p }: { org: O; p: P }) {
  const [s] = await q<{ asked: boolean; preview: boolean; branch: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM jobs WHERE project_id = $1 AND requested_by LIKE 'repo:%') AS asked,
            EXISTS (SELECT 1 FROM jobs WHERE project_id = $1 AND action = 'deploy' AND env LIKE 'pr-%' AND status = 'succeeded') AS preview,
            EXISTS (SELECT 1 FROM jobs WHERE project_id = $1 AND action = 'deploy' AND env NOT LIKE 'pr-%' AND status = 'succeeded') AS branch`, [p.id]);
  const owner = p.repo.split("/")[0], v = { app: p.app, owner };
  const steps: [boolean, React.ReactNode][] = [
    [true, <>Project added: app <code>{p.app}</code>, repository <code>{p.repo}</code>, server {p.server}.</>],
    [s.asked, <>The two files are in the repository and its workflow has reached Shiplet.</>],
    [s.preview, p.previews ? <>A pull request got its preview.</> : <>Previews are off (Settings).</>],
    [s.branch, p.prod_branch ? <>A push to <code>{p.prod_branch}</code> deployed production.</> : <>No branch deploys yet (Settings → What deploys).</>],
  ];
  return (<>
    <Card title="Steps">
      <ol className="steps">{steps.map(([done, text], i) => <li key={i} className={done ? "done" : ""}><span>{text}</span></li>)}</ol>
    </Card>
    <Card title="1. Add the files">
      <p>In a terminal, inside the repository (it writes the files below, filled in for this project, and nothing else):</p>
      <CopyBlock name="terminal" text={`curl -fsSL ${cpUrl()}/init.sh | bash -s -- --app ${p.app}`} />
      <p className="row-sub">Or copy them by hand:</p>
      <CopyBlock name=".infradeploy/infra.yml" text={fill(INFRA_YML, v)} />
      <CopyBlock name=".github/workflows/shiplet.yml" text={fill(WORKFLOW_YML, v)} />
      <details className="panel"><summary>AGENTS.md section, for coding agents</summary><CopyBlock name="AGENTS.md" text={fill(AGENTS_MD, v)} /></details>
    </Card>
    <Card title="2. Check three things">
      <ul className="plain checks-list">
        <li><b>A Dockerfile</b> at the repository root builds and runs the app. <Link href="/docs#dockerfile">Examples</Link></li>
        <li><b>Another registry</b> than GitHub&apos;s, or <b>your own workflow</b>? Both work: <Link href="/docs#registries">registries</Link>,
          {" "}<Link href="/docs#own-workflow">your own workflow</Link>.</li>
        <li><b>port</b> in <code>infra.yml</code> is the port the app listens on, and <b>health_path</b> answers 200 once it&apos;s up.</li>
        <li>In GitHub, <b>Settings → Actions → General → Workflow permissions</b> allows read and write (the default on new repositories).</li>
      </ul>
    </Card>
    <Card title="3. Push and open a pull request">
      <p>Commit the files and open a pull request. Within a few minutes a comment on it links the preview, or says what to fix.
        No repository variables or secrets are needed: GitHub proves to Shiplet which repository is asking.</p>
      <p className="row-sub">Full guide: <Link href="/docs">{cpUrl().replace(/^https:\/\//, "")}/docs</Link></p>
    </Card>
  </>);
}

async function AccessTab({ org, p, envs, previews, isAdmin }: { org: O; p: P; envs: Awaited<ReturnType<typeof liveEnvs>>; previews: string[]; isAdmin: boolean }) {
  if (!isAdmin) return (<Card title="Who can open previews"><p>{p.preview_members === "all" ? `Everyone in ${org.name}, signed in with GitHub.` : "Owners, admins and chosen groups."}</p><p className="row-sub">Admins change this.</p></Card>);
  const [groups, chosen, guests, tokens] = await Promise.all([listGroups(org.id), previewGroups(p.id), listGuestLinks(p.id), listAgentTokens(p.id)]);
  return (<>
    <Card title="Members">
      <MembersAccess org={org.slug} project={p.id} orgName={org.name} access={p.preview_access} members={p.preview_members}
        groups={groups.map((g) => ({ id: g.id, name: g.name, count: g.members.length }))} chosen={chosen} />
    </Card>
    <Card title="Guests: share links">
      <p className="row-sub">For people outside {org.name}. Anyone with the link gets in until it expires or you withdraw it.</p>
        <GuestLinks org={org.slug} project={p.id} envs={previews} links={guests} />
      </Card>
      <Card title="Sign-in rule">
        <SignInLock org={org.slug} project={p.id} locked={p.preview_auth_locked} />
      </Card>
      <Card title="Open a preview to everyone">
        <p className="row-sub">No sign-in at all, for anyone with the address, until the time you choose (at most 7 days). For a demo or a
          client review; for one person, a share link is safer. Never production.</p>
        <PublicPreviews org={org.slug} project={p.id} previews={previews} open={p.preview_public} />
      </Card>
      <Card title="Agents: access tokens">
        <p className="row-sub">For coding agents and test runners: sent as the <code>X-Preview-Token</code> header, never passed to the app. Revoked within a minute.</p>
        <AgentTokens org={org.slug} project={p.id} envs={previews} tokens={tokens} previewUrl={envs.find((e) => e.env.startsWith("pr-"))?.url ?? ""} />
      </Card>
  </>);
}

async function ActivityTab({ org, p }: { org: O; p: P }) {
  const jobs = await q<{ id: string; action: string; env: string; status: string; requested_by: string; params: { op?: string } | null; created_at: Date }>(
    "SELECT id, action, env, status, requested_by, params, created_at FROM jobs WHERE project_id = $1 AND action <> 'logs' ORDER BY created_at DESC LIMIT 40", [p.id]);
  return (
    <Card>
      <List empty="Nothing yet.">
        {jobs.map((j) => (
          <Row key={j.id} href={`/o/${org.slug}/jobs/${j.id}`} title={what(j)} badge={<StatusBadge status={j.status} />}
            sub={`${who(j.requested_by)} · ${ago(j.created_at)}`} />))}
      </List>
    </Card>);
}
