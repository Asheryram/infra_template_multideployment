// Preview passes: proof, signed by the control plane, that a signed-in member of the project's organization may open one
// preview host. The gate on the server (agent/agent.py `gate`) checks them with the public key from /api/v1/preview-auth/jwks.
//
// The ES256 key is derived from AUTH_SECRET (HKDF, info "preview-pass-v1"): no extra secret to store or leak, and rotating
// AUTH_SECRET rotates it. A pass is good for one host, one server and PASS_TTL seconds; removing someone from the
// organization locks them out within that time.
import { createECDH, createHash, createPrivateKey, createPublicKey, hkdfSync, type KeyObject } from "node:crypto";
import { SignJWT, exportJWK } from "jose";
import { q } from "./db";

export const PASS_TTL = 60 * 60;
const N = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");   // P-256 order

let cached: { priv: KeyObject; pub: KeyObject; kid: string } | null = null;
function key() {
  if (cached) return cached;
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET is missing or too short");
  // 48 bytes of HKDF output reduced mod n-1, +1: a uniformly distributed valid P-256 private scalar
  const okm = Buffer.from(hkdfSync("sha256", secret, "infra-control-plane", "preview-pass-v1", 48));
  const d = (BigInt("0x" + okm.toString("hex")) % (N - 1n)) + 1n;
  const dBuf = Buffer.from(d.toString(16).padStart(64, "0"), "hex");
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(dBuf);
  const pubRaw = ecdh.getPublicKey();                                  // 0x04 || x || y
  const b64u = (b: Buffer) => b.toString("base64url");
  const jwk = { kty: "EC", crv: "P-256", d: b64u(dBuf), x: b64u(pubRaw.subarray(1, 33)), y: b64u(pubRaw.subarray(33)) };
  const priv = createPrivateKey({ key: jwk, format: "jwk" });
  const pub = createPublicKey(priv);
  const kid = createHash("sha256").update(pub.export({ type: "spki", format: "der" })).digest("hex").slice(0, 16);
  cached = { priv, pub, kid };
  return cached;
}

export async function jwks() {
  const k = key();
  return { keys: [{ ...(await exportJWK(k.pub)), kid: k.kid, alg: "ES256", use: "sig" }] };
}

export async function issuePass(p: { serverId: string; host: string; app: string; env: string; login: string; maxExp?: Date }) {
  const k = key();
  const exp = Math.min(Math.floor(Date.now() / 1000) + PASS_TTL, p.maxExp ? Math.floor(p.maxExp.getTime() / 1000) : Infinity);
  return new SignJWT({ host: p.host, app: p.app, env: p.env })
    .setProtectedHeader({ alg: "ES256", kid: k.kid, typ: "JWT" })
    .setIssuer(process.env.PUBLIC_URL ?? "control-plane")
    .setAudience(`server:${p.serverId}`)
    .setSubject(p.login)
    .setIssuedAt()
    .setExpirationTime(exp)
    .setJti(crypto.randomUUID())
    .sign(k.priv);
}

/** The hosts an environment really serves (from its latest successful deploy), so passes can't be sent anywhere else. */
export async function envHosts(projectId: string, env: string) {
  const [j] = await q<{ url: string; urls: string }>(
    `SELECT url, urls FROM jobs WHERE project_id = $1 AND env = $2 AND status = 'succeeded' AND action IN ('deploy', 'redeploy', 'destroy')
      ORDER BY finished_at DESC LIMIT 1`, [projectId, env]);
  if (!j) return [];
  const hosts = new Set<string>();
  for (const part of [j.url, ...j.urls.split(/\s+/)]) {
    const u = part.includes("=") && !part.startsWith("http") ? part.slice(part.indexOf("=") + 1) : part;
    try { if (u) hosts.add(new URL(u).host.toLowerCase()); } catch { /* not a URL */ }
  }
  return [...hosts];
}

/** An agent access token: a long-lived pass for one project's previews (all of them, or one environment), sent as the
 *  X-Preview-Token header. It is never stored; its jti is, so it can be revoked (servers refresh a revocation list). */
export async function issueAgentToken(p: { serverId: string; app: string; env: string; name: string; jti: string; expires: Date }) {
  const k = key();
  return new SignJWT({ typ: "agent", app: p.app, env: p.env })
    .setProtectedHeader({ alg: "ES256", kid: k.kid, typ: "JWT" })
    .setIssuer(process.env.PUBLIC_URL ?? "control-plane")
    .setAudience(`server:${p.serverId}`)
    .setSubject(`token:${p.name}`)
    .setIssuedAt()
    .setExpirationTime(Math.floor(p.expires.getTime() / 1000))
    .setJti(p.jti)
    .sign(k.priv);
}
