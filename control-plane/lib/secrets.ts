import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** A random credential shown once to a person or agent; only sha256(token) is ever stored. */
export const newToken = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export function sameHash(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
