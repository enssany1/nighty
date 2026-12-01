import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { attachmentRoot } from "../storage/local-storage";

/**
 * Encrypts secrets kept in the database (Teams webhook URLs, single sign-on client secrets) with AES-256-GCM.
 * The key comes from NIGHTY_SECRET_KEY (32 bytes, base64). Without it, a key is created once inside the
 * attachments volume: that volume survives updates and is in every backup, so the key does too.
 */
const VERSION = "v1";
let cached: Buffer | null = null;

export function secretKeyPath() { return path.join(attachmentRoot(), ".nighty-secret.key"); }

function key(): Buffer {
  if (cached) return cached;
  const configured = process.env.NIGHTY_SECRET_KEY?.trim();
  if (configured) {
    const decoded = Buffer.from(configured, "base64");
    if (decoded.length !== 32) throw new Error("NIGHTY_SECRET_KEY must be 32 bytes, base64-encoded (for example: openssl rand -base64 32)");
    cached = decoded;
    return cached;
  }
  const file = secretKeyPath();
  try {
    cached = Buffer.from(readFileSync(file, "utf8").trim(), "base64");
  } catch {
    mkdirSync(path.dirname(file), { recursive: true });
    cached = randomBytes(32);
    writeFileSync(file, cached.toString("base64"), { mode: 0o600, flag: "wx" });
  }
  if (cached.length !== 32) throw new Error(`The secret key in ${file} is not 32 bytes`);
  return cached;
}

export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function openSecret(sealed: string): string {
  const [version, iv, tag, data] = sealed.split(":");
  if (version !== VERSION || !iv || !tag || !data) throw new Error("Unrecognised secret format");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
}

/** For tests only. */
export function resetSecretKeyCache() { cached = null; }
