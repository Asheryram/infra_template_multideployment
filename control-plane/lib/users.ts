// People. The stable identity is the GitHub numeric id: usernames can be renamed and then taken by someone else, so a
// username is only ever used to look somebody up, never to decide what they may do.
import { pool, q } from "./db";

export class NotFound extends Error { status = 404 as const; }

export const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;   // GitHub's own username rule

export type GitHubUser = { id: number; login: string; name: string | null };
export type Lookup = (login: string) => Promise<GitHubUser | null>;

/** GitHub's public profile API. GITHUB_LOOKUP_TOKEN (any token, no scopes) lifts the 60-per-hour anonymous limit. */
export const githubLookup: Lookup = async (login) => {
  const r = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "infra-control-plane",
      ...(process.env.GITHUB_LOOKUP_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_LOOKUP_TOKEN}` } : {}) },
    cache: "no-store",
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub lookup failed (HTTP ${r.status}); try again in a minute`);
  const u = (await r.json()) as { id: number; login: string; name?: string | null; type?: string };
  if (u.type && u.type !== "User") return null;            // organizations and bots can't sign in
  return { id: u.id, login: u.login, name: u.name ?? null };
};

/** Insert or refresh a person by GitHub id. Another row still holding this username (its owner renamed away) gives it up. */
async function upsert(g: GitHubUser, signedIn: boolean) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("UPDATE users SET login = login || '~' || id WHERE lower(login) = lower($1) AND github_id <> $2", [g.login, g.id]);
    const { rows: [u] } = await c.query<{ id: string; login: string }>(
      `INSERT INTO users (github_id, login, name, last_login_at) VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END)
       ON CONFLICT (github_id) DO UPDATE SET login = EXCLUDED.login, name = COALESCE(EXCLUDED.name, users.name),
         last_login_at = CASE WHEN $4 THEN now() ELSE users.last_login_at END
       RETURNING id, login`, [g.id, g.login, g.name, signedIn]);
    await c.query("COMMIT");
    return u;
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}

export const recordSignIn = (g: GitHubUser) => upsert(g, true);

/** The person with this GitHub username: from our table if they're known, otherwise looked up on GitHub and added,
 *  so they can be given access before their first sign-in. */
export async function resolveLogin(login: string, lookup: Lookup = githubLookup) {
  login = login.trim().replace(/^@/, "");
  if (!LOGIN.test(login)) throw new NotFound("that isn't a valid GitHub username");
  const g = await lookup(login);
  if (!g) throw new NotFound(`there's no GitHub user called ${login}`);
  return upsert(g, false);
}
