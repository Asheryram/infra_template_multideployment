import { listPeople } from "@/lib/admin";
import { Badge, Card, List, Row } from "../../ui";

export const dynamic = "force-dynamic";

const when = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);

export default async function People() {
  const people = await listPeople();
  return (
    <>
      <div className="page-head"><h1>People</h1>
        <p>Everyone who has signed in or been added by username. They see nothing until they belong to an organization.</p></div>
      <Card title={`${people.length} people`}>
        <List>
          {people.map((p) => (
            <Row key={p.id} title={p.login} badge={!p.last_login_at ? <Badge tone="idle">not signed in yet</Badge> : undefined}
              sub={<>{p.orgs || "no organization: waiting for access"}{p.last_login_at && ` · last sign-in ${when(p.last_login_at)}`}</>} />))}
        </List>
      </Card>
    </>
  );
}
