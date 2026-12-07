// GET /api/v1/preview-auth/jwks — the public key servers' preview gates check passes with. Public by design.
import { NextResponse } from "next/server";
import { jwks } from "@/lib/passes";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await jwks(), { headers: { "Cache-Control": "public, max-age=300" } });
}
