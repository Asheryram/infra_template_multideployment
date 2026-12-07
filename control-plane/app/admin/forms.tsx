"use client";
import { useActionState } from "react";
import { addMember, createOrganization, removeMember, rename, setRole, suspend, type Result } from "./actions";

const ROLE_HELP: Record<string, string> = {
  viewer: "viewer: sees deploys and previews",
  operator: "operator: + redeploys",
  maintainer: "maintainer: + manages projects",
  admin: "admin: + servers and members",
  owner: "owner: everything, incl. admins",
};

function Message({ r }: { r: Result }) {
  if (r?.error) return <p className="error" role="alert">{r.error}</p>;
  if (r?.message) return <p className="ok" role="status">{r.message}</p>;
  return null;
}

export function CreateOrg() {
  const [r, action, pending] = useActionState(createOrganization, null);
  return (<>
    <form className="row" action={action}>
      <label>Organization name<input name="name" placeholder="Acme Ltd" required minLength={2} maxLength={60} /></label>
      <label>Owner&apos;s GitHub username<input name="owner" placeholder="octocat" required autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
      <button disabled={pending}>{pending ? "Creating…" : "Create organization"}</button>
    </form>
    <p className="hint">The owner doesn&apos;t need to have signed in yet: they&apos;ll find the organization when they do.</p>
    <Message r={r} />
  </>);
}

export function AddMember({ org }: { org: string }) {
  const [r, action, pending] = useActionState(addMember, null);
  return (<>
    <form className="row" action={action}><input type="hidden" name="org" value={org} />
      <label>GitHub username<input name="login" placeholder="octocat" required autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
      <label>Role<select name="role" defaultValue="admin">
        {Object.entries(ROLE_HELP).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
      <button disabled={pending}>{pending ? "Adding…" : "Add member"}</button>
    </form>
    <Message r={r} />
  </>);
}

export function RoleSelect({ org, user, role }: { org: string; user: string; role: string }) {
  const [r, action, pending] = useActionState(setRole, null);
  return (<>
    <form action={action} className="inline"><input type="hidden" name="org" value={org} /><input type="hidden" name="user" value={user} />
      <select name="role" defaultValue={role} disabled={pending} aria-label="Role" onChange={(e) => e.currentTarget.form?.requestSubmit()}>
        {Object.keys(ROLE_HELP).map((x) => <option key={x} value={x}>{x}</option>)}</select></form>
    <Message r={r} />
  </>);
}

export function RemoveMember({ org, user, login }: { org: string; user: string; login: string }) {
  const [r, action, pending] = useActionState(removeMember, null);
  return (<>
    <form action={action} className="inline" onSubmit={(e) => { if (!confirm(`Remove ${login} from this organization?`)) e.preventDefault(); }}>
      <input type="hidden" name="org" value={org} /><input type="hidden" name="user" value={user} />
      <button className="quiet danger" disabled={pending}>Remove</button></form>
    <Message r={r} />
  </>);
}

export function Rename({ org, name }: { org: string; name: string }) {
  const [r, action, pending] = useActionState(rename, null);
  return (<>
    <form className="row" action={action}><input type="hidden" name="org" value={org} />
      <label>Name<input name="name" defaultValue={name} required minLength={2} maxLength={60} /></label>
      <button disabled={pending}>Rename</button></form>
    <Message r={r} />
  </>);
}

export function Suspend({ org, name, suspended }: { org: string; name: string; suspended: boolean }) {
  const [r, action, pending] = useActionState(suspend, null);
  if (suspended) return (<>
    <form className="row" action={action}><input type="hidden" name="org" value={org} /><input type="hidden" name="suspend" value="0" />
      <button disabled={pending}>Restore organization</button></form>
    <Message r={r} />
  </>);
  return (<>
    <p className="hint">Members lose access, invite links stop working and its repos can&apos;t deploy. Nothing is deleted and you can restore it.</p>
    <form className="row" action={action}><input type="hidden" name="org" value={org} /><input type="hidden" name="suspend" value="1" />
      <input type="hidden" name="expected" value={name} />
      <label>Type <b>{name}</b> to confirm<input name="confirm" required autoComplete="off" /></label>
      <button className="danger-solid" disabled={pending}>Suspend</button></form>
    <Message r={r} />
  </>);
}
