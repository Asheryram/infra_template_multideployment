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

const CHUNK = 8 * 1024 * 1024;

/** Encrypt a file of any size, chunk by chunk, to the server's key. Format (read by agent/agent.py decrypt_upload):
 *  "IFE1.<wrapped key>.<8-byte nonce>\n", then per chunk [u32 length][u8 last][AES-GCM ciphertext], IV nonce||u32(i),
 *  AAD "<aad>/<i>/<last>": chunks can't be reordered, dropped or truncated without the server noticing. */
export async function sealFile(publicPem: string, file: Blob, aad: string, onProgress?: (done: number) => void): Promise<Blob> {
  const subtle = globalThis.crypto.subtle;
  const rsa = await subtle.importKey("spki", pemToDer(publicPem), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["wrapKey"]);
  const aes = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(8));
  const wrapped = await subtle.wrapKey("raw", aes, rsa, { name: "RSA-OAEP" });
  const enc = new TextEncoder();
  const parts: BlobPart[] = [enc.encode(`IFE1.${b64(wrapped)}.${b64(nonce)}\n`)];
  const count = Math.max(1, Math.ceil(file.size / CHUNK));
  for (let i = 0; i < count; i++) {
    const last = i === count - 1 ? 1 : 0;
    const plain = await file.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer();
    const iv = new Uint8Array(12);
    iv.set(nonce, 0);
    new DataView(iv.buffer).setUint32(8, i);
    const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(`${aad}/${i}/${last}`) }, aes, plain));
    const head = new Uint8Array(5);
    new DataView(head.buffer).setUint32(0, ct.length);
    head[4] = last;
    parts.push(head, ct);
    onProgress?.(Math.min(file.size, (i + 1) * CHUNK));
  }
  return new Blob(parts, { type: "application/octet-stream" });
}
