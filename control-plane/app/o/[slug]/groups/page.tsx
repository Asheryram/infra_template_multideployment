import { currentUser } from "@/auth";
import { listGroups } from "@/lib/access";
import { atLeast, members, orgFor } from "@/lib/orgs";
import { GroupCard, NewGroup } from "../access-forms";

export const dynamic = "force-dynamic";

export default async function Groups({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const u = (await currentUser())!;
  const org = await orgFor(u.id, slug);
  const [groups, people] = await Promise.all([listGroups(org.id), members(org.id)]);
  const manage = atLeast(org.role, "admin");
  return (
    <>
      <h1>Groups</h1>
      <p className="lead">Groups decide who may open a project&apos;s previews when it isn&apos;t open to everyone in {org.name}.
        Choose them per project, under &quot;Who can open previews&quot;.</p>
      {manage && <section><NewGroup org={org.slug} /></section>}
      <h2>{groups.length} group{groups.length === 1 ? "" : "s"}</h2>
      <section>
        {groups.length === 0 ? <p className="muted">No groups yet.</p> : groups.map((g) => (
          <GroupCard key={g.id} org={org.slug} group={g} canManage={manage}
            others={people.filter((p) => !g.members.some((m) => m.user_id === String(p.user_id))).map((p) => ({ user_id: String(p.user_id), login: p.login }))} />))}
      </section>
    </>
  );
}
