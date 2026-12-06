import { notFound } from "next/navigation";
import { currentUser } from "@/auth";
import { CAN, ROLES, atLeast, members, orgFor } from "@/lib/orgs";
import { Invite, Remove, RoleSelect } from "../forms";

export const dynamic = "force-dynamic";

export default async function Members({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);
  if (org.personal) notFound();
  const list = await members(org.id);
  const manage = atLeast(org.role, CAN.manageMembers), owner = org.role === "owner";
  return (
    <>
      <h1>Members</h1>
      <p className="lead">Everyone here can see this organization&apos;s servers, projects and deploys. What else they can do depends on their role.</p>
      <section>
        <table><thead><tr><th>Person</th><th>Role</th><th></th></tr></thead><tbody>
          {list.map((m) => {
            const self = String(m.user_id) === String(u.id);
            const canEdit = manage && !self && (owner || !atLeast(m.role, "admin"));
            return (
              <tr key={m.user_id}><td>{m.login}{m.name ? <span className="muted"> · {m.name}</span> : null}{self && <span className="muted"> (you)</span>}</td>
                <td>{canEdit ? <RoleSelect org={org.slug} user={m.user_id} role={m.role} roles={owner ? [...ROLES] : ROLES.filter((r) => !atLeast(r, "admin"))} /> : m.role}</td>
                <td>{self ? <Remove org={org.slug} user={m.user_id} label="Leave" /> : canEdit && <Remove org={org.slug} user={m.user_id} label="Remove" />}</td></tr>);
          })}
        </tbody></table>
      </section>
      {manage && (<><h2>Invite someone</h2><section><Invite org={org.slug} canInviteAdmins={owner} /></section></>)}
    </>
  );
}
