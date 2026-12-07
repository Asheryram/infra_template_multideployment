import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, signOut } from "@/auth";
import { isPlatformAdmin } from "@/lib/admin";
import { myOrgs } from "@/lib/orgs";

export const dynamic = "force-dynamic";

/** Sends you to your first active organization. Someone who belongs to none is told how to get access. */
export default async function Dashboard() {
  const u = await currentUser();
  if (!u) redirect("/");
  const orgs = (await myOrgs(u.id)).filter((o) => !o.suspended);
  if (orgs.length) redirect(`/o/${orgs[0].slug}`);
  if (isPlatformAdmin(u)) redirect("/admin");
  return (
    <>
      <h1>No organization yet</h1>
      <p className="lead">You&apos;re signed in as <b>{u.login}</b>, but you haven&apos;t been added to an organization.</p>
      <section>
        <p>Ask your administrator to add your GitHub username, <code>{u.login}</code>, to your team&apos;s organization,
          or open the invite link they sent you. Then reload this page.</p>
        <p><Link href="/dashboard">Reload</Link></p>
      </section>
      <form action={async () => { "use server"; await signOut({ redirectTo: "/" }); }} style={{ marginTop: 16 }}>
        <button className="quiet">Sign out</button></form>
    </>
  );
}
