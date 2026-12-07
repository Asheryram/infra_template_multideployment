// One address for the live site. Vercel serves production under several hostnames (infra-control-plane.vercel.app,
// <project>-<team>.vercel.app, <project>-git-<branch>-…); GitHub sign-in only works on the one it was set up for
// (PUBLIC_URL), because the browser keeps its sign-in cookie per hostname. Every other production hostname is sent to
// PUBLIC_URL with the same path and query (308 keeps POSTs intact). Preview deployments are left alone.
import { NextResponse, type NextRequest } from "next/server";

const canonical = (() => {
  try { return process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL) : null; } catch { return null; }
})();

export function middleware(req: NextRequest) {
  if (!canonical || process.env.VERCEL_ENV !== "production") return NextResponse.next();
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "").toLowerCase();
  if (!host || host === canonical.host) return NextResponse.next();
  const to = new URL(req.nextUrl.pathname + req.nextUrl.search, canonical);
  return NextResponse.redirect(to, 308);
}

// everything except Next's own static files
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"] };
