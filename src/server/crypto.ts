// No "server-only" import: the demo seed (run with tsx) uses it too. The key is read from the environment at
// runtime, so nothing secret is bundled.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Field encryption for small secrets we must be able to read back (direct-payment instructions).
// AES-256-GCM with DATA_ENCRYPTION_KEY: 32 bytes, as base64 or hex. Required in production (env.ts);
// development and tests use a fixed key so they work without one.

function key(): Buffer {
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim();
  if (raw) {
    const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (k.length !== 32) throw new Error("DATA_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64).");
    return k;
  }
  if (process.env.NODE_ENV === "production") throw new Error("DATA_ENCRYPTION_KEY is missing.");
  return createHash("sha256").update("tierup-development-only-key").digest();
}

/** "iv.tag.ciphertext", each base64. */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}

export function decrypt(sealed: string): string {
  const [iv, tag, data] = sealed.split(".").map((p) => Buffer.from(p, "base64"));
  if (!iv || !tag || !data) throw new Error("Malformed encrypted value.");
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
