import { listPeople } from "@/lib/admin";

export const dynamic = "force-dynamic";

const when = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);

export default async function People() {
  const people = await listPeople();
  return (
    <>
      <h1>People</h1>
      <p className="lead">Everyone who has signed in, or been added to an organization by username. Anyone can sign in with GitHub,
        but they see nothing until they belong to an organization.</p>
      <section>
        <table className="cards"><thead><tr><th>GitHub user</th><th>Organizations</th><th>Last sign-in</th></tr></thead><tbody>
          {people.map((p) => (
            <tr key={p.id}>
              <td data-label="GitHub user"><b>{p.login}</b>{p.name ? <span className="muted"> · {p.name}</span> : null}</td>
              <td data-label="Organizations">{p.orgs || <span className="muted">none: waiting for access</span>}</td>
              <td data-label="Last sign-in">{when(p.last_login_at) ?? <span className="muted">never</span>}</td>
            </tr>))}
        </tbody></table>
      </section>
    </>
  );
}
