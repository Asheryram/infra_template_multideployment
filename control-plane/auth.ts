import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { q } from "@/lib/db";
import { recordSignIn } from "@/lib/users";

// Sign in with GitHub (AUTH_GITHUB_ID / AUTH_GITHUB_SECRET / AUTH_SECRET). Only the public profile is requested:
// the control plane never needs access to anyone's code. Repos prove who they are with OIDC at deploy time.
export const { handlers, auth, signIn, signOut } = NextAuth({
  // GitHub now returns an `iss` parameter on the OAuth callback (RFC 9207). Without the real issuer configured, the
  // library compares it with a placeholder and rejects every login ("unexpected iss").
  providers: [GitHub({ issuer: "https://github.com/login/oauth", authorization: { params: { scope: "read:user" } } })],
  callbacks: {
    async signIn({ profile }) {
      if (!profile?.id || !profile.login) return false;
      // Anyone with a GitHub account may sign in; what they then see depends only on the organizations a platform
      // admin (or an organization admin) has added them to. Nobody can create an organization for themselves.
      await recordSignIn({ id: Number(profile.id), login: String(profile.login), name: (profile.name as string | null) ?? null });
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
  const [u] = await q<{ id: string; login: string; github_id: string }>(
    "SELECT id, login, github_id::text FROM users WHERE github_id = $1", [s.githubId]);
  return u ?? null;
}
