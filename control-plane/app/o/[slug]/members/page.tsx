import { currentUser } from "@/auth";
import { q } from "@/lib/db";
import { CAN, atLeast, grantable, members, orgFor, ROLES } from "@/lib/orgs";
import { AddByLogin, Invite, Remove, RoleSelect } from "../forms";

export const dynamic = "force-dynamic";

const when = (d: Date) => new Date(d).toISOString().slice(0, 16).replace("T", " ");

export default async function Members({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);
  const list = await members(org.id);
  const manage = atLeast(org.role, CAN.manageMembers), owner = org.role === "owner";
  const log = await q<{ at: Date; actor: string; action: string; detail: string }>(
    "SELECT at, actor, action, detail FROM audit WHERE org_id = $1 ORDER BY at DESC LIMIT 30", [org.id]);
  return (
    <>
      <h1>Members</h1>
      <p className="lead">Everyone here can see this organization&apos;s servers, projects and deploys. What else they can do depends on their role.</p>
      <section>
        <table className="cards"><thead><tr><th>Person</th><th>Role</th><th></th></tr></thead><tbody>
          {list.map((m) => {
            const self = String(m.user_id) === String(u.id);
            const canEdit = manage && !self && (owner || !atLeast(m.role, "admin"));
            return (
              <tr key={m.user_id}>
                <td data-label="Person"><b>{m.login}</b>{m.name ? <span className="muted"> · {m.name}</span> : null}{self && <span className="muted"> (you)</span>}
                  {!m.signed_in && <span className="muted"> · hasn&apos;t signed in yet</span>}</td>
                <td data-label="Role">{canEdit ? <RoleSelect org={org.slug} user={m.user_id} role={m.role} roles={owner ? [...ROLES] : ROLES.filter((r) => !atLeast(r, "admin"))} /> : m.role}</td>
                <td data-label="">{self ? <Remove org={org.slug} user={m.user_id} label="Leave" /> : canEdit && <Remove org={org.slug} user={m.user_id} label="Remove" />}</td>
              </tr>);
          })}
        </tbody></table>
      </section>
      {manage && (<>
        <h2>Add someone</h2>
        <section>
          <p className="hint">By GitHub username: they get access as soon as they sign in.</p>
          <AddByLogin org={org.slug} roles={grantable(org.role)} />
          <h3>Or send an invite link</h3>
          <Invite org={org.slug} canInviteAdmins={owner} />
        </section>
      </>)}
      <h2>Activity</h2>
      <section>
        {log.length === 0 ? <p className="muted">Nothing yet.</p> : (
          <table className="cards"><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>
            {log.map((l, i) => <tr key={i}><td data-label="When">{when(l.at)}</td><td data-label="Who">{l.actor}</td>
              <td data-label="What">{l.action} <span className="muted">{l.detail}</span></td></tr>)}
          </tbody></table>)}
      </section>
    </>
  );
}
