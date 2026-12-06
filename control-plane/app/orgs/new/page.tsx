import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/auth";
import { NewOrg } from "../../o/[slug]/forms";

export const dynamic = "force-dynamic";

export default async function NewOrganization() {
  if (!(await currentUser())) redirect("/");
  return (
    <>
      <p><Link href="/dashboard">← Back</Link></p>
      <h1>New organization</h1>
      <p className="lead">A team space: its own servers, projects and members. You become its owner.</p>
      <section><NewOrg /></section>
    </>
  );
}
