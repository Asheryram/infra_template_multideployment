// GET /api/v1/preview-auth/revoked?server=<id> — agent tokens a server's preview gate must refuse (revoked or of a
// deleted project, not yet expired). Public: the list holds token ids only, which grant nothing.
import { NextResponse } from "next/server";
import { revokedFor } from "@/lib/access";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const server = new URL(req.url).searchParams.get("server") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(server)) return NextResponse.json({ error: "server id" }, { status: 400 });
  return NextResponse.json({ jtis: await revokedFor(server) }, { headers: { "Cache-Control": "no-store" } });
}
