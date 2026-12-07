// GET /init.sh — the repo installer (see lib/starter.ts). Plain text, so it can be read before it is run.
import { initScript } from "@/lib/starter";

export const dynamic = "force-static";

export function GET() {
  return new Response(initScript(), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
