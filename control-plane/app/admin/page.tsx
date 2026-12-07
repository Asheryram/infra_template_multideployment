import Link from "next/link";
import { listOrgs } from "@/lib/admin";
import { CreateOrg } from "./forms";

export const dynamic = "force-dynamic";

export default async function AdminOrgs() {
  const orgs = await listOrgs();
  return (
    <>
      <h1>Organizations</h1>
      <p className="lead">Only platform admins create organizations. Each one gets an owner, who can then add their own team.</p>

      <h2>New organization</h2>
      <section><CreateOrg /></section>

      <h2>All organizations <span className="muted">({orgs.length})</span></h2>
      <section>
        {orgs.length === 0 ? <p className="muted">None yet.</p> : (
          <table className="cards"><thead><tr><th>Name</th><th>Owners</th><th>Members</th><th>Servers</th><th>Projects</th><th>Status</th></tr></thead><tbody>
            {orgs.map((o) => (
              <tr key={o.id}>
                <td data-label="Name"><Link href={`/admin/orgs/${o.id}`}><b>{o.name}</b></Link></td>
                <td data-label="Owners">{o.owners || <span className="error">no owner</span>}</td>
                <td data-label="Members">{o.members}</td>
                <td data-label="Servers">{o.servers}</td>
                <td data-label="Projects">{o.projects}</td>
                <td data-label="Status">{o.suspended ? <span className="pill bad">suspended</span> : <span className="pill good">active</span>}</td>
              </tr>))}
          </tbody></table>)}
      </section>
    </>
  );
}
