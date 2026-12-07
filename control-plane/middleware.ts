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

// Pages people open in a browser. Not /api/v1 (agents and GitHub Actions POST there and don't follow redirects, so a
// server or repo still configured with an older address keeps working), and not Next's own static files.
export const config = { matcher: ["/((?!api/v1/|_next/static|_next/image|favicon.ico|icon.svg).*)"] };
