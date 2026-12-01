import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const b64url = (value: Buffer | string) => Buffer.from(value).toString("base64url");

/** A minimal OpenID Connect provider for tests: discovery, keys, and a token endpoint that checks PKCE. */
export class MockOidcProvider {
  issuer = "";
  readonly clientId = "nighty-test-client";
  readonly clientSecret = "test-secret-value";
  private server: Server | null = null;
  private readonly keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  private readonly codes = new Map<string, { claims: Record<string, unknown>; nonce: string; challenge: string; redirectUri: string }>();
  tokenRequests = 0;
  /** Set to change what the next token response does wrong. */
  tamper: null | "wrong-nonce" | "wrong-audience" | "bad-signature" = null;

  async start() {
    this.server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", this.issuer || "http://127.0.0.1");
      const json = (status: number, body: unknown) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
      if (url.pathname === "/.well-known/openid-configuration") return json(200, {
        issuer: this.issuer, authorization_endpoint: `${this.issuer}/authorize`, token_endpoint: `${this.issuer}/token`, jwks_uri: `${this.issuer}/jwks`,
        response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
      });
      // A sign-in page that approves at once, as the person in login_hint, for browser walkthroughs.
      if (url.pathname === "/authorize") {
        const query = this.authorize(url.href, { email: url.searchParams.get("login_hint") ?? "aisha@demo-bank.example", email_verified: true, name: "Signed in via SSO" });
        response.writeHead(302, { location: `${url.searchParams.get("redirect_uri")}?${query}` });
        return response.end();
      }
      if (url.pathname === "/jwks") return json(200, { keys: [{ ...this.keys.publicKey.export({ format: "jwk" }), kid: "test-key", use: "sig", alg: "RS256" }] });
      if (url.pathname === "/token" && request.method === "POST") {
        let body = "";
        request.on("data", (chunk) => { body += chunk; });
        request.on("end", () => {
          this.tokenRequests += 1;
          const form = new URLSearchParams(body);
          const basic = request.headers.authorization?.startsWith("Basic ") ? Buffer.from(request.headers.authorization.slice(6), "base64").toString().split(":").map(decodeURIComponent) : [form.get("client_id"), form.get("client_secret")];
          if (basic[0] !== this.clientId || basic[1] !== this.clientSecret) return json(401, { error: "invalid_client" });
          const issued = this.codes.get(form.get("code") ?? "");
          this.codes.delete(form.get("code") ?? "");
          if (!issued) return json(400, { error: "invalid_grant" });
          const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
          if (challenge !== issued.challenge || form.get("redirect_uri") !== issued.redirectUri) return json(400, { error: "invalid_grant", error_description: "PKCE or redirect mismatch" });
          const now = Math.floor(Date.now() / 1000);
          const payload = { iss: this.issuer, aud: this.tamper === "wrong-audience" ? "someone-else" : this.clientId, sub: randomBytes(8).toString("hex"), iat: now, exp: now + 300, nonce: this.tamper === "wrong-nonce" ? "forged" : issued.nonce, ...issued.claims };
          const signingInput = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "test-key" }))}.${b64url(JSON.stringify(payload))}`;
          const signature = this.tamper === "bad-signature" ? randomBytes(256) : sign("sha256", Buffer.from(signingInput), this.keys.privateKey);
          return json(200, { access_token: randomBytes(16).toString("hex"), token_type: "Bearer", expires_in: 300, id_token: `${signingInput}.${b64url(signature)}` });
        });
        return undefined;
      }
      return json(404, { error: "not_found" });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** Plays the person signing in at the provider: returns the query Nighty's callback receives. */
  authorize(authorizationUrl: string, claims: Record<string, unknown>) {
    const url = new URL(authorizationUrl);
    const code = randomBytes(16).toString("hex");
    this.codes.set(code, { claims, nonce: url.searchParams.get("nonce") ?? "", challenge: url.searchParams.get("code_challenge") ?? "", redirectUri: url.searchParams.get("redirect_uri") ?? "" });
    return `code=${code}&state=${encodeURIComponent(url.searchParams.get("state") ?? "")}`;
  }

  async stop() { await new Promise<void>((resolve) => this.server?.close(() => resolve()) ?? resolve()); }
}
