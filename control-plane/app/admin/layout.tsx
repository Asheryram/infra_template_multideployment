import type { ReactNode } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { currentUser, signOut } from "@/auth";
import { isPlatformAdmin } from "@/lib/admin";

export const dynamic = "force-dynamic";

/** The admin area answers 404 to everyone who isn't a platform admin, signed in or not. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const u = await currentUser();
  if (!u) redirect("/");
  if (!isPlatformAdmin(u)) notFound();
  return (
    <>
      <header className="top">
        <span className="badge">Platform admin</span>
        <nav><Link href="/admin">Organizations</Link><Link href="/admin/people">People</Link><Link href="/dashboard">My dashboard</Link></nav>
        <form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }}>
          <span className="muted">{u.login}</span> <button className="quiet">Sign out</button></form>
      </header>
      {children}
    </>
  );
}
