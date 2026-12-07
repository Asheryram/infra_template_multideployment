// POST /api/uploads — hands the browser a short-lived token to upload ONE encrypted dump straight to Blob storage
// (files are encrypted in the browser first: lib/client/seal.ts sealFile). Only maintainers of the project get one, only
// for uploads/<project>/<uuid>.enc, at most 5 GB, and the file expires after a day if no job uses it. A file the server
// has taken is deleted at once (lib/jobs.ts reportJob).
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { currentUser } from "@/auth";
import { json } from "@/lib/http";
import { Denied, atLeast, orgFor } from "@/lib/orgs";
import { projectIn } from "@/lib/vars";

export const dynamic = "force-dynamic";

const PATH = /^uploads\/([0-9a-f-]{36})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.enc$/;

export async function POST(request: Request) {
  let body: HandleUploadBody;
  try { body = (await request.json()) as HandleUploadBody; } catch { return json(400, { error: "bad json" }); }
  try {
    const r = await handleUpload({
      body, request,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const u = await currentUser();
        if (!u) throw new Denied(403, "signed out");
        const { org: slug } = JSON.parse(clientPayload ?? "{}") as { org?: string };
        const m = pathname.match(PATH);
        if (!m || !slug) throw new Denied(403, "bad upload path");
        const org = await orgFor(u.id, slug);
        if (!atLeast(org.role, "maintainer")) throw new Denied(403, "uploading needs the maintainer role");
        await projectIn(org, m[1]);                       // the project must belong to this organization
        return {
          allowedContentTypes: ["application/octet-stream"],
          maximumSizeInBytes: 5 * 1024 ** 3,
          addRandomSuffix: true,
          ttlDays: 1,
          tokenPayload: JSON.stringify({ user: u.login, project: m[1] }),
        };
      },
    });
    return json(200, r);
  } catch (e) {
    return json(e instanceof Denied ? e.status : 400, { error: e instanceof Denied ? e.message : "upload refused" });
  }
}
