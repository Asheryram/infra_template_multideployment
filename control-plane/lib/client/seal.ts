// Runs in the BROWSER (and in Node for tests): seals a secret to a server's public key with WebCrypto.
// Format v1.<wrapped key>.<iv>.<ciphertext>, base64: RSA-OAEP-SHA256 wraps a fresh AES-256-GCM key; the project,
// scope and name are the GCM associated data, so the agent refuses a value moved to another variable.
const b64 = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = "";
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
};

function pemToDer(pem: string) {
  const body = pem.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, "").replace(/\s+/g, "");
  const raw = atob(body);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function seal(publicPem: string, value: string, aad: string): Promise<string> {
  const subtle = globalThis.crypto.subtle;
  const rsa = await subtle.importKey("spki", pemToDer(publicPem), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["wrapKey"]);
  const aes = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder();
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, aes, enc.encode(value));
  const wrapped = await subtle.wrapKey("raw", aes, rsa, { name: "RSA-OAEP" });
  return `v1.${b64(wrapped)}.${b64(iv)}.${b64(ct)}`;
}
