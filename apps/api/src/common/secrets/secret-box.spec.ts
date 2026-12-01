import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openSecret, resetSecretKeyCache, sealSecret, secretKeyPath } from "./secret-box";

describe("secret box", () => {
  const original = { key: process.env.NIGHTY_SECRET_KEY, attachments: process.env.ATTACHMENTS_PATH };
  afterEach(() => { process.env.NIGHTY_SECRET_KEY = original.key; process.env.ATTACHMENTS_PATH = original.attachments; resetSecretKeyCache(); });

  it("round-trips with a configured key and never stores the plain text", () => {
    process.env.NIGHTY_SECRET_KEY = Buffer.alloc(32, 7).toString("base64");
    resetSecretKeyCache();
    const sealed = sealSecret("https://example.webhook.office.com/secret-path");
    expect(sealed).not.toContain("secret-path");
    expect(sealed).not.toBe(sealSecret("https://example.webhook.office.com/secret-path"));
    expect(openSecret(sealed)).toBe("https://example.webhook.office.com/secret-path");
  });

  it("rejects tampered values and keys of the wrong size", () => {
    process.env.NIGHTY_SECRET_KEY = Buffer.alloc(32, 7).toString("base64");
    resetSecretKeyCache();
    const parts = sealSecret("value").split(":");
    parts[3] = Buffer.from("other").toString("base64");
    expect(() => openSecret(parts.join(":"))).toThrow();
    process.env.NIGHTY_SECRET_KEY = Buffer.alloc(16).toString("base64");
    resetSecretKeyCache();
    expect(() => sealSecret("value")).toThrow(/32 bytes/);
  });

  it("creates a private key file inside the attachments volume when no key is configured, and reuses it", () => {
    delete process.env.NIGHTY_SECRET_KEY;
    process.env.ATTACHMENTS_PATH = path.join(mkdtempSync(path.join(tmpdir(), "nighty-")), "attachments");
    resetSecretKeyCache();
    const sealed = sealSecret("value");
    const file = secretKeyPath();
    // Only the attachments folder is a persistent volume in Docker, so the key must live inside it.
    expect(path.dirname(file)).toBe(process.env.ATTACHMENTS_PATH);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const saved = readFileSync(file, "utf8");
    resetSecretKeyCache();
    expect(openSecret(sealed)).toBe("value");
    expect(readFileSync(file, "utf8")).toBe(saved);
  });
});
