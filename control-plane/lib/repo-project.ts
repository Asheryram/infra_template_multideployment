// Which project a workflow run is for. GitHub's signed OIDC token says which repository is asking; the request names
// the project id (INFRA_PROJECT_ID, optional) or the app name from its .infradeploy/infra.yml. So a repo with one app
// needs no repository variables at all, and nothing in the request can reach another repository's project.
import { q } from "./db";
import { UUID } from "./http";
import { NAME, type Project } from "./rules";

export type RepoProject = Project & { id: string; server_id: string; org_id: string; suspended: boolean };
const COLS = `p.id, p.server_id, p.app, p.repo, p.prod_branch, p.staging_branch, p.develop_branch, p.previews, p.org_id,
              o.suspended_at IS NOT NULL AS suspended`;

/** → the project, or [status, reason]. */
export async function projectForRepo(repository: string, body: { project?: string; app?: string }): Promise<RepoProject | [number, string]> {
  if (body.project) {
    if (!UUID.test(body.project)) return [400, "project must be the project id from the dashboard"];
    const [p] = await q<RepoProject>(`SELECT ${COLS} FROM projects p JOIN organizations o ON o.id = p.org_id WHERE p.id = $1`, [body.project]);
    if (!p || p.repo.toLowerCase() !== repository.toLowerCase()) return [403, "this project is not registered for this repository"];
    return p;
  }
  const app = body.app ?? "";
  if (!NAME.test(app)) return [400, "send the app name from .infradeploy/infra.yml (or INFRA_PROJECT_ID)"];
  const rows = await q<RepoProject>(
    `SELECT ${COLS} FROM projects p JOIN organizations o ON o.id = p.org_id WHERE lower(p.repo) = lower($1) AND p.app = $2`, [repository, app]);
  if (rows.length === 0) return [403, `no Shiplet project for ${repository} with app "${app}": add it in the dashboard (Add a project)`];
  if (rows.length > 1) return [409, `${repository} has app "${app}" on several servers: set the INFRA_PROJECT_ID repository variable to choose one`];
  return rows[0];
}

/** A GitHub Actions token handed over so the server can pull a private image: GitHub's shapes only, or nothing. */
export const pullToken = (t: unknown) => (typeof t === "string" && /^(ghs|ghp|github_pat)_[A-Za-z0-9_]{16,250}$/.test(t) ? t : null);
