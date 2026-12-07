import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { currentUser, signOut } from "@/auth";
import { isPlatformAdmin } from "@/lib/admin";
import { MainNav } from "../o/[slug]/nav";
import { Brand } from "../ui";

export const dynamic = "force-dynamic";

/** The admin area answers 404 to everyone who isn't a platform admin, signed in or not. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const u = await currentUser();
  if (!u) redirect("/");
  if (!isPlatformAdmin(u)) notFound();
  return (
    <>
      <header className="top">
        <div className="top-row">
          <Brand />
          <span className="grow"><span className="badge">Platform admin</span></span>
          <form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }}>
            <button className="avatar-btn" title={`Signed in as ${u.login}. Sign out`}><span className="avatar" aria-hidden="true">{u.login.slice(0, 1).toUpperCase()}</span><span className="avatar-name">{u.login}</span><span className="avatar-out">Sign out</span></button></form>
        </div>
        <MainNav links={[["/admin", "Organizations"], ["/admin/servers", "Servers"], ["/admin/people", "People"], ["/dashboard", "My dashboard"]]} />
      </header>
      {children}
    </>
  );
}
