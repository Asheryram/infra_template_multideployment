import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser, signOut } from "@/auth";
import { isPlatformAdmin } from "@/lib/admin";
import { MainNav } from "./nav";
import { Brand } from "../../ui";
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
  const base = `/o/${org.slug}`;
  const links: [string, string][] = [[base, "Overview"], [`${base}/members`, "Members"], [`${base}/groups`, "Groups"]];
  if (admin) links.push(["/admin", "Admin"]);
  return (
    <>
      <header className="top">
        <div className="top-row">
          <Brand />
          <details className="switcher grow">
            <summary>{org.name} <span className="muted">· {org.role}</span></summary>
            <ul>
              {orgs.map((o) => <li key={o.slug}><Link href={`/o/${o.slug}`}>{o.name}</Link> <span className="muted">{o.role}</span></li>)}
              {admin && <li><Link href="/admin">Platform admin</Link></li>}
            </ul>
          </details>
          <form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }}>
            <button className="avatar-btn" title={`Signed in as ${u.login}. Sign out`}><span className="avatar" aria-hidden="true">{u.login.slice(0, 1).toUpperCase()}</span><span className="avatar-name">{u.login}</span><span className="avatar-out">Sign out</span></button></form>
        </div>
        <MainNav links={links} />
      </header>
      {children}
    </>
  );
}
