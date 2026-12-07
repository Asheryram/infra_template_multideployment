import { createLocalJWKSet, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

// App repos authenticate with GitHub Actions' own OIDC token: no shared secret to leak or rotate. GitHub signs a
// short-lived JWT saying which repository, ref and workflow is running; we verify it against GitHub's public keys.
export const GITHUB_ISSUER = "https://token.actions.githubusercontent.com";
// OIDC_TEST_JWKS (a JWKS JSON string) replaces GitHub's keys for local end-to-end tests; ignored in production builds.
let jwks: JWTVerifyGetKey =
  process.env.OIDC_TEST_JWKS && process.env.NODE_ENV !== "production"
    ? createLocalJWKSet(JSON.parse(process.env.OIDC_TEST_JWKS))
    : createRemoteJWKSet(new URL(`${GITHUB_ISSUER}/.well-known/jwks`));

/** Tests only: verify against local keys. Refused in production. */
export function useTestKeys(keys: JWTVerifyGetKey) {
  if (process.env.NODE_ENV === "production") throw new Error("test keys are not allowed in production");
  jwks = keys;
}

export type RepoIdentity = { repository: string; ref: string; event: string; sha: string; actor: string };

export async function verifyRepoToken(authorization: string | null): Promise<RepoIdentity> {
  const token = authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new Error("missing bearer token");
  // Comma-separated: while the dashboard moves to a new address, repos still configured with the old one keep deploying.
  const audience = (process.env.OIDC_AUDIENCE ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!audience.length) throw new Error("OIDC_AUDIENCE is not configured");
  const { payload } = await jwtVerify(token, jwks, { issuer: GITHUB_ISSUER, audience, clockTolerance: 30 });
  const repository = String(payload.repository ?? "");
  if (!repository) throw new Error("token has no repository claim");
  return {
    repository, ref: String(payload.ref ?? ""), event: String(payload.event_name ?? ""),
    sha: String(payload.sha ?? ""), actor: String(payload.actor ?? ""),
  };
}
