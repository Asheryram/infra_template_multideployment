import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser, signOut } from "@/auth";
import { isPlatformAdmin } from "@/lib/admin";
import { Denied, myOrgs, orgFor } from "@/lib/orgs";

export const dynamic = "force-dynamic";

export default async function OrgLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const u = await currentUser();
  if (!u) redirect("/");
  let org;
  try { org = await orgFor(u.id, slug); } catch (e) {
    if (e instanceof Denied && e.status === 403) return (
      <><h1>Organization suspended</h1><p className="lead">{e.message}</p><p><Link href="/dashboard">Back</Link></p></>);
    if (e instanceof Denied) notFound();
    throw e;
  }
  const orgs = (await myOrgs(u.id)).filter((o) => !o.suspended);
  const admin = isPlatformAdmin(u);
  return (
    <>
      <header className="top">
        <details className="switcher">
          <summary>{org.name} <span className="muted">· {org.role}</span></summary>
          <ul>
            {orgs.map((o) => <li key={o.slug}><Link href={`/o/${o.slug}`}>{o.name}</Link> <span className="muted">{o.role}</span></li>)}
            {admin && <li><Link href="/admin">Platform admin →</Link></li>}
          </ul>
        </details>
        <nav><Link href={`/o/${org.slug}`}>Overview</Link><Link href={`/o/${org.slug}/members`}>Members</Link><Link href={`/o/${org.slug}/groups`}>Groups</Link>{admin && <Link href="/admin">Admin</Link>}</nav>
        <form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }}>
          <span className="muted">{u.login}</span> <button className="quiet">Sign out</button></form>
      </header>
      {children}
    </>
  );
}
