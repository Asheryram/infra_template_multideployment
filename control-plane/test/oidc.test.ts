import { test } from "node:test";
import assert from "node:assert/strict";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { GITHUB_ISSUER, useTestKeys, verifyRepoToken } from "../lib/oidc.ts";

process.env.OIDC_AUDIENCE = "https://deploy.example.test";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const other = await generateKeyPair("RS256");
useTestKeys(createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }] }));

const sign = (claims: Record<string, unknown>, opts: { aud?: string; iss?: string; key?: CryptoKey; exp?: string } = {}) =>
  new SignJWT({ repository: "acme/shop", ref: "refs/heads/main", event_name: "push", sha: "abc", actor: "dev", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(opts.iss ?? GITHUB_ISSUER)
    .setAudience(opts.aud ?? "https://deploy.example.test").setIssuedAt().setExpirationTime(opts.exp ?? "5m")
    .sign(opts.key ?? privateKey);

test("a valid GitHub token gives the repository and ref", async () => {
  const who = await verifyRepoToken(`Bearer ${await sign({})}`);
  assert.equal(who.repository, "acme/shop");
  assert.equal(who.ref, "refs/heads/main");
});

test("wrong audience, issuer, key, expiry or no token are all refused", async () => {
  await assert.rejects(verifyRepoToken(`Bearer ${await sign({}, { aud: "https://evil.test" })}`));
  await assert.rejects(verifyRepoToken(`Bearer ${await sign({}, { iss: "https://evil.test" })}`));
  await assert.rejects(verifyRepoToken(`Bearer ${await sign({}, { key: other.privateKey })}`));
  await assert.rejects(verifyRepoToken(`Bearer ${await sign({}, { exp: "-10m" })}`));
  await assert.rejects(verifyRepoToken(null));
  await assert.rejects(verifyRepoToken(`Bearer ${await sign({ repository: "" })}`));
});
