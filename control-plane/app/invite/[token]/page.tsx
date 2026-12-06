import { redirect } from "next/navigation";
import { currentUser, signIn } from "@/auth";
import { audit } from "@/lib/db";
import { Denied, acceptInvite } from "@/lib/orgs";

export const dynamic = "force-dynamic";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const u = await currentUser();
  if (!u) return (
    <>
      <h1>You&apos;ve been invited to an organization</h1>
      <p className="lead">Sign in with GitHub to accept.</p>
      <form action={async () => { "use server"; await signIn("github", { redirectTo: `/invite/${token}` }); }}>
        <button>Sign in with GitHub</button></form>
    </>);
  // accepting is an explicit click, never a side effect of just opening the link
  async function accept() {
    "use server";
    const me = (await currentUser())!;
    let slug = "";
    try { slug = await acceptInvite(me.id, token); } catch (e) { if (e instanceof Denied) redirect(`/invite/${token}?error=1`); throw e; }
    await audit(`user:${me.login}`, "member:join", slug);
    redirect(`/o/${slug}`);
  }
  return (
    <>
      <h1>Join the organization?</h1>
      <p className="lead">Signed in as {u.login}. The link works once; if it was already used or is older than 7 days, ask for a new one.</p>
      <form action={accept}><button>Accept invite</button></form>
    </>);
}
