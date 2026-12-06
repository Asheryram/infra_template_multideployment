import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser, signOut } from "@/auth";
import { Denied, myOrgs, orgFor } from "@/lib/orgs";

export const dynamic = "force-dynamic";

export default async function OrgLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const u = await currentUser();
  if (!u) redirect("/");
  let org;
  try { org = await orgFor(u.id, slug); } catch (e) { if (e instanceof Denied) notFound(); throw e; }
  const orgs = await myOrgs(u.id);
  return (
    <>
      <header className="top">
        <details className="switcher">
          <summary>{org.name} <span className="muted">· {org.personal ? "personal" : org.role}</span></summary>
          <ul>
            {orgs.map((o) => <li key={o.slug}><Link href={`/o/${o.slug}`}>{o.name}</Link> <span className="muted">{o.personal ? "personal" : o.role}</span></li>)}
            <li><Link href="/orgs/new">+ New organization</Link></li>
          </ul>
        </details>
        <nav><Link href={`/o/${org.slug}`}>Overview</Link>{!org.personal && <Link href={`/o/${org.slug}/members`}>Members</Link>}</nav>
        <form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }}>
          <span className="muted">{u.login}</span> <button className="quiet">Sign out</button></form>
      </header>
      {children}
    </>
  );
}
