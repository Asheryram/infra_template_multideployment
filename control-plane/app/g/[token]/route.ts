// GET /g/<token> — a guest share link. Valid links put a cookie on this site (for that project, until the link expires)
// and send the guest to the preview, or to the list of previews the link covers. The preview's gate then sends them
// to /preview-auth, which turns the cookie into a one-hour pass. Revoked or expired links stop working at once.
import { NextResponse } from "next/server";
import { guestLink } from "@/lib/access";
import { q } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const base = process.env.PUBLIC_URL ?? new URL(req.url).origin;
  const g = await guestLink(token);
  if (!g) return NextResponse.redirect(`${base}/guest?expired=1`, 303);
  await q("UPDATE guest_links SET last_used_at = now() WHERE id = $1", [g.id]);
  let to = `${base}/guest?project=${g.project_id}`;
  if (g.env && !g.env.includes(",")) {              // one preview: straight there; several: the guest page lists them
    const [j] = await q<{ url: string }>(`SELECT url FROM jobs WHERE project_id = $1 AND env = $2 AND status = 'succeeded'
                                           AND action IN ('deploy', 'redeploy') AND url <> '' ORDER BY finished_at DESC LIMIT 1`, [g.project_id, g.env]);
    if (j?.url) to = j.url;
  }
  const res = NextResponse.redirect(to, 303);
  res.cookies.set(`ig_${g.project_id.replace(/-/g, "")}`, token, {
    httpOnly: true, secure: true, sameSite: "lax", path: "/", expires: new Date(g.expires_at),
  });
  return res;
}
