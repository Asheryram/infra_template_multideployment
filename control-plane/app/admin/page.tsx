import { listOrgs } from "@/lib/admin";
import { CreateOrg } from "./forms";
import { AddPanel, Badge, Card, List, Row } from "../ui";

export const dynamic = "force-dynamic";

export default async function AdminOrgs() {
  const orgs = await listOrgs();
  return (
    <>
      <div className="page-head"><h1>Organizations</h1>
        <p>Only platform admins create organizations. Each gets an owner, who then adds their own team.</p></div>
      <Card title={`${orgs.length} organization${orgs.length === 1 ? "" : "s"}`}>
        <List empty="None yet.">
          {orgs.map((o) => (
            <Row key={o.id} href={`/admin/orgs/${o.id}`} title={o.name}
              badge={o.suspended ? <Badge tone="bad">suspended</Badge> : undefined}
              sub={<>{o.owners ? `owner ${o.owners}` : <span className="error">no owner</span>} · {o.members} member{o.members === 1 ? "" : "s"} · {o.servers} server{o.servers === 1 ? "" : "s"} · {o.projects} project{o.projects === 1 ? "" : "s"}</>} />))}
        </List>
        <AddPanel label="Create an organization" open={orgs.length === 0}><CreateOrg /></AddPanel>
      </Card>
    </>
  );
}
