import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { q } from "@/lib/db";
import { ensurePersonalOrg } from "@/lib/orgs";

// Sign in with GitHub (AUTH_GITHUB_ID / AUTH_GITHUB_SECRET / AUTH_SECRET). Only the public profile is requested:
// the control plane never needs access to anyone's code. Repos prove who they are with OIDC at deploy time.
export const { handlers, auth, signIn, signOut } = NextAuth({
  // GitHub now returns an `iss` parameter on the OAuth callback (RFC 9207). Without the real issuer configured, the
  // library compares it with a placeholder and rejects every login ("unexpected iss").
  providers: [GitHub({ issuer: "https://github.com/login/oauth", authorization: { params: { scope: "read:user" } } })],
  callbacks: {
    async signIn({ profile }) {
      if (!profile?.id || !profile.login) return false;
      const [u] = await q<{ id: string }>(`INSERT INTO users (github_id, login, name) VALUES ($1, $2, $3)
               ON CONFLICT (github_id) DO UPDATE SET login = EXCLUDED.login, name = EXCLUDED.name RETURNING id`,
        [profile.id, profile.login, profile.name ?? null]);
      await ensurePersonalOrg(u.id, String(profile.login));   // everyone starts with a personal organization
      return true;
    },
    async jwt({ token, profile }) {
      if (profile?.id) token.githubId = String(profile.id);
      return token;
    },
    async session({ session, token }) {
      (session as unknown as { githubId?: string }).githubId = token.githubId as string | undefined;
      return session;
    },
  },
});

/** The signed-in user's row, or null. */
export async function currentUser() {
  const s = (await auth()) as unknown as { githubId?: string } | null;
  if (!s?.githubId) return null;
  const [u] = await q<{ id: string; login: string }>("SELECT id, login FROM users WHERE github_id = $1", [s.githubId]);
  return u ?? null;
}
