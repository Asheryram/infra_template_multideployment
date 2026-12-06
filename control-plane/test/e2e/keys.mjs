// test-only OIDC issuer: prints the JWKS; `sign <repo> <ref>` prints a token
import fs from "node:fs";
import { SignJWT, exportJWK, generateKeyPair, importJWK } from "jose";
const f = process.env.E2E_DIR + "/priv.json";
if (process.argv[2] === "init") {
  const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
  fs.writeFileSync(f, JSON.stringify(await exportJWK(privateKey)));
  console.log(JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }] }));
} else {
  const key = await importJWK(JSON.parse(fs.readFileSync(f)), "RS256");
  console.log(await new SignJWT({ repository: process.argv[3], ref: process.argv[4], event_name: "pull_request", sha: "abc", actor: "dev" })
    .setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer("https://token.actions.githubusercontent.com")
    .setAudience("http://localhost:3100").setIssuedAt().setExpirationTime("5m").sign(key));
}
