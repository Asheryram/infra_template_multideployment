"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/auth";
import {
  adminAddMember, adminCreateOrg, adminRemoveMember, adminRenameOrg, adminSetRole, adminSuspend, requireAdmin,
} from "@/lib/admin";
import { Denied } from "@/lib/orgs";

export type Result = { ok?: boolean; error?: string; message?: string } | null;

const field = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Every admin action re-checks the caller: a server action is a public endpoint, the page that shows it is not a guard. */
async function admin() {
  return requireAdmin(await currentUser());
}
async function guarded(fn: () => Promise<Result>): Promise<Result> {
  try { return await fn(); } catch (e) { if (e instanceof Denied) return { error: e.message }; throw e; }
}

export async function createOrganization(_: Result, f: FormData): Promise<Result> {
  const a = await admin();
  let id = "";
  const r = await guarded(async () => {
    id = (await adminCreateOrg(a, field(f, "name"), field(f, "owner"))).id;
    return { ok: true };
  });
  if (id) { revalidatePath("/admin"); redirect(`/admin/orgs/${id}`); }
  return r;
}

export async function addMember(_: Result, f: FormData): Promise<Result> {
  const a = await admin();
  return guarded(async () => {
    const org = field(f, "org"), role = field(f, "role");
    const u = await adminAddMember(a, org, field(f, "login"), role);
    revalidatePath(`/admin/orgs/${org}`);
    return { ok: true, message: `${u.login} added as ${role}.` };
  });
}

export async function setRole(_: Result, f: FormData): Promise<Result> {
  const a = await admin();
  return guarded(async () => {
    const org = field(f, "org");
    await adminSetRole(a, org, field(f, "user"), field(f, "role"));
    revalidatePath(`/admin/orgs/${org}`);
    return { ok: true };
  });
}

export async function removeMember(_: Result, f: FormData): Promise<Result> {
  const a = await admin();
  return guarded(async () => {
    const org = field(f, "org");
    await adminRemoveMember(a, org, field(f, "user"));
    revalidatePath(`/admin/orgs/${org}`);
    return { ok: true };
  });
}

export async function rename(_: Result, f: FormData): Promise<Result> {
  const a = await admin();
  return guarded(async () => {
    const org = field(f, "org");
    await adminRenameOrg(a, org, field(f, "name"));
    revalidatePath(`/admin/orgs/${org}`);
    revalidatePath("/admin");
    return { ok: true, message: "Renamed." };
  });
}

export async function suspend(_: Result, f: FormData): Promise<Result> {
  const a = await admin();
  return guarded(async () => {
    const org = field(f, "org"), on = field(f, "suspend") === "1";
    if (on && field(f, "confirm") !== field(f, "expected"))
      return { error: "type the organization's name exactly to confirm" };
    await adminSuspend(a, org, on);
    revalidatePath(`/admin/orgs/${org}`);
    revalidatePath("/admin");
    return { ok: true, message: on ? "Suspended." : "Restored." };
  });
}
