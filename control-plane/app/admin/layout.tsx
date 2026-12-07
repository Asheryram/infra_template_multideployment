import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { currentUser, signOut } from "@/auth";
import { isPlatformAdmin } from "@/lib/admin";
import { MainNav } from "../o/[slug]/nav";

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
          <span className="grow"><span className="badge">Platform admin</span></span>
          <form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }}>
            <button className="quiet avatar-btn">{u.login} · Sign out</button></form>
        </div>
        <MainNav links={[["/admin", "Organizations"], ["/admin/people", "People"], ["/dashboard", "My dashboard"]]} />
      </header>
      {children}
    </>
  );
}
