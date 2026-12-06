import { redirect } from "next/navigation";
import { currentUser } from "@/auth";
import { ensurePersonalOrg, myOrgs } from "@/lib/orgs";

export const dynamic = "force-dynamic";

/** Sends you to your first organization (personal one first). */
export default async function Dashboard() {
  const u = await currentUser();
  if (!u) redirect("/");
  let orgs = await myOrgs(u.id);
  if (!orgs.length) { await ensurePersonalOrg(u.id, u.login); orgs = await myOrgs(u.id); }
  redirect(`/o/${orgs[0].slug}`);
}
