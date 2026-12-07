import { currentUser } from "@/auth";
import { q } from "@/lib/db";
import { CAN, ROLES, atLeast, grantable, members, orgFor } from "@/lib/orgs";
import { AddByLogin, Invite, Remove, RoleSelect } from "../forms";
import { AddPanel, Badge, Card, List, Row, ago, auditLine } from "../../../ui";

export const dynamic = "force-dynamic";

export default async function Members({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);
  const [list, log] = await Promise.all([members(org.id), q<{ at: Date; actor: string; action: string; detail: string }>(
    "SELECT at, actor, action, detail FROM audit WHERE org_id = $1 ORDER BY at DESC LIMIT 30", [org.id])]);
  const manage = atLeast(org.role, CAN.manageMembers), owner = org.role === "owner";
  return (
    <>
      <div className="page-head"><h1>Members</h1>
        <p>Everyone here sees this organization&apos;s servers, projects and deploys. Their role decides what else they can do.</p></div>
      <Card title={`${list.length} member${list.length === 1 ? "" : "s"}`}>
        <List>
          {list.map((m) => {
            const self = String(m.user_id) === String(u.id);
            const canEdit = manage && !self && (owner || !atLeast(m.role, "admin"));
            return (
              <Row key={m.user_id}
                title={<>{m.login}{self && <span className="kv"> (you)</span>}</>}
                badge={!m.signed_in ? <Badge tone="idle">not signed in yet</Badge> : undefined}
                sub={m.name ?? undefined}
                right={<>
                  {canEdit ? <RoleSelect org={org.slug} user={m.user_id} role={m.role} roles={owner ? [...ROLES] : ROLES.filter((r) => !atLeast(r, "admin"))} />
                    : <Badge tone={m.role === "owner" || m.role === "admin" ? "info" : "idle"}>{m.role}</Badge>}
                  {self ? <Remove org={org.slug} user={m.user_id} label="Leave" /> : canEdit && <Remove org={org.slug} user={m.user_id} label="Remove" />}
                </>} />);
          })}
        </List>
        {manage && (<>
          <AddPanel label="Add someone by GitHub username"><AddByLogin org={org.slug} roles={grantable(org.role)} /></AddPanel>
          <AddPanel label="Create an invite link"><Invite org={org.slug} canInviteAdmins={owner} /></AddPanel>
        </>)}
      </Card>
      <Card title="Activity">
        <List empty="Nothing yet.">
          {log.map((l, i) => <Row key={i} title={<span className="activity">{auditLine(l)}</span>} sub={ago(l.at)} />)}
        </List>
      </Card>
    </>
  );
}
