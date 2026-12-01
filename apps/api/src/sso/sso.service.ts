import { runAsSystem } from "../database/tenant-context";
import { randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import * as argon2 from "argon2";
import type * as OpenIdClient from "openid-client" with { "resolution-mode": "import" };

// openid-client ships only as an ES module. Node 22 and later load it with require(), and Jest
// converts it, so the rest of this CommonJS build can use it directly.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const oidc = require("openid-client") as typeof OpenIdClient;
import type * as Jose from "jose" with { "resolution-mode": "import" };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const jose = require("jose") as typeof Jose;
import { PrismaService } from "../database/prisma.service";
import { AuditService, type AuditMetadata } from "../audit/audit.service";
import { AuthService } from "../auth/auth.service";
import type { AuthenticatedSession } from "../auth/auth.types";
import { openSecret, sealSecret } from "../common/secrets/secret-box";

export type SsoProviderName = "ENTRA" | "GOOGLE" | "OIDC";
export interface SsoSettingsInput {
  provider: SsoProviderName; tenant?: string; issuer?: string; clientId: string; clientSecret?: string;
  emailDomains: string[]; enabled: boolean; ssoOnly: boolean; autoCreateUsers: boolean;
}

/** A sign-in that cannot go on; the code is shown to the person on the sign-in page. */
export class SsoFailure extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

const STATE_MINUTES = 10;
const DISCOVERY_CACHE_MINUTES = 60;
/** Consumer mail domains: anyone can get an address there, so they never identify a company. */
const PUBLIC_DOMAINS = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com"]);
const MULTI_TENANT = new Set(["common", "organizations", "consumers"]);

export function publicUrl() { return process.env.PUBLIC_URL?.trim().replace(/\/$/, "") || null; }
export function redirectUri() { const base = publicUrl(); return base ? `${base}/api/auth/sso/callback` : null; }
const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

/** The issuer to trust: one Entra tenant, Google, or an HTTPS issuer the company names. */
export function resolveIssuer(input: Pick<SsoSettingsInput, "provider" | "tenant" | "issuer">): string {
  if (input.provider === "GOOGLE") return "https://accounts.google.com";
  if (input.provider === "ENTRA") {
    const tenant = input.tenant?.trim().toLowerCase() ?? "";
    if (MULTI_TENANT.has(tenant)) throw new BadRequestException("Use your own Directory (tenant) ID, not \"common\": otherwise people from any Microsoft tenant could try to sign in.");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tenant) && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(tenant)) throw new BadRequestException("Enter the Directory (tenant) ID from Microsoft Entra, for example 72f988bf-86f1-41af-91ab-2d7cd011db47.");
    return `https://login.microsoftonline.com/${tenant}/v2.0`;
  }
  let url: URL;
  try { url = new URL(input.issuer?.trim() ?? ""); } catch { throw new BadRequestException("Enter the identity provider's issuer address, starting with https://"); }
  if (url.protocol !== "https:" && process.env.NIGHTY_OIDC_ALLOW_HTTP !== "true") throw new BadRequestException("The issuer address must start with https://");
  return url.toString().replace(/\/$/, "");
}

export function normalizeDomains(values: string[]): string[] {
  const domains = [...new Set(values.map((value) => value.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
  if (!domains.length) throw new BadRequestException("Add at least one email domain, such as bank.com");
  for (const domain of domains) {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw new BadRequestException(`"${domain}" is not an email domain`);
    if (PUBLIC_DOMAINS.has(domain)) throw new BadRequestException(`${domain} is a public email service, so it cannot identify your company`);
  }
  return domains.sort();
}

/** The email address the provider vouches for, if it belongs to the company. */
export function checkIdentity(provider: SsoProviderName, emailDomains: string[], claims: Record<string, unknown>): string {
  const email = String(claims.email ?? (provider === "ENTRA" ? claims.preferred_username ?? claims.upn ?? "" : "")).trim().toLowerCase();
  if (!email.includes("@")) throw new SsoFailure("no-email", "The identity provider did not share an email address. Ask your administrator to add the email claim.");
  if (provider !== "ENTRA" && claims.email_verified === false) throw new SsoFailure("unverified", "Your email address is not verified with the identity provider.");
  if (!emailDomains.includes(domainOf(email))) throw new SsoFailure("domain", `${email} is not in one of your company's single sign-on domains.`);
  // A personal Google account has no hosted domain; only the company's Workspace accounts do.
  if (provider === "GOOGLE" && (typeof claims.hd !== "string" || !emailDomains.includes(claims.hd.toLowerCase()))) throw new SsoFailure("domain", "Sign in with your company's Google Workspace account, not a personal Google account.");
  return email;
}

@Injectable()
export class SsoService {
  private readonly logger = new Logger(SsoService.name);
  private readonly discovered = new Map<string, { at: number; config: OpenIdClient.Configuration }>();
  private readonly keySets = new Map<string, ReturnType<typeof Jose.createRemoteJWKSet>>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  private async configuration(row: { issuer: string; clientId: string; clientSecretSealed: string; updatedAt: Date }) {
    const key = `${row.issuer}|${row.clientId}|${row.updatedAt.getTime()}`;
    const cached = this.discovered.get(key);
    if (cached && Date.now() - cached.at < DISCOVERY_CACHE_MINUTES * 60_000) return cached.config;
    const insecure = process.env.NIGHTY_OIDC_ALLOW_HTTP === "true" && row.issuer.startsWith("http://");
    const config = await oidc.discovery(new URL(row.issuer), row.clientId, openSecret(row.clientSecretSealed), undefined, insecure ? { execute: [oidc.allowInsecureRequests] } : undefined);
    this.discovered.set(key, { at: Date.now(), config });
    return config;
  }

  private async verifySignature(config: OpenIdClient.Configuration, idToken: string, clientId: string) {
    const metadata = config.serverMetadata();
    if (!metadata.jwks_uri) throw new Error("The identity provider publishes no signing keys");
    let keys = this.keySets.get(metadata.jwks_uri);
    if (!keys) { keys = jose.createRemoteJWKSet(new URL(metadata.jwks_uri), { timeoutDuration: 10_000 }); this.keySets.set(metadata.jwks_uri, keys); }
    await jose.jwtVerify(idToken, keys, { issuer: metadata.issuer, audience: clientId, algorithms: ["RS256", "RS384", "RS512", "PS256", "ES256", "ES384"] });
  }

  private assertAdmin(auth: AuthenticatedSession) {
    if (!auth.companyAdmin) throw new ForbiddenException("Only company administrators can change single sign-on");
  }

  async settings(auth: AuthenticatedSession) {
    this.assertAdmin(auth);
    const row = await this.prisma.companySso.findUnique({ where: { companyId: auth.user.companyId } });
    const tenant = row?.provider === "ENTRA" ? row.issuer.split("/")[3] ?? "" : "";
    return {
      publicUrlConfigured: publicUrl() !== null, redirectUri: redirectUri(),
      configured: !!row, provider: row?.provider ?? null, tenant, issuer: row?.issuer ?? null, clientId: row?.clientId ?? null,
      emailDomains: row?.emailDomains ?? [], enabled: row?.enabled ?? false, ssoOnly: row?.ssoOnly ?? false, autoCreateUsers: row?.autoCreateUsers ?? false,
    };
  }

  async save(auth: AuthenticatedSession, input: SsoSettingsInput, metadata: AuditMetadata) {
    this.assertAdmin(auth);
    if (!redirectUri()) throw new BadRequestException("Single sign-on needs the server's public address (PUBLIC_URL) to be set first.");
    const companyId = auth.user.companyId;
    const issuer = resolveIssuer(input);
    const emailDomains = normalizeDomains(input.emailDomains);
    const current = await this.prisma.companySso.findUnique({ where: { companyId } });
    if (!current && !input.clientSecret) throw new BadRequestException("Enter the client secret");
    // Another company's domains are hidden from this company's request, so this check runs installation-wide.
    const taken = await runAsSystem(() => this.prisma.companySso.findFirst({ where: { companyId: { not: companyId }, emailDomains: { hasSome: emailDomains } }, select: { emailDomains: true } }));
    if (taken) throw new ConflictException(`${emailDomains.find((domain) => taken.emailDomains.includes(domain))} already signs in to another company`);
    const data = {
      provider: input.provider, issuer, clientId: input.clientId.trim(), emailDomains, enabled: input.enabled, ssoOnly: input.enabled && input.ssoOnly, autoCreateUsers: input.autoCreateUsers,
      clientSecretSealed: input.clientSecret ? sealSecret(input.clientSecret.trim()) : current!.clientSecretSealed,
    };
    if (data.enabled) {
      // Turning it on only once the provider answers, so a typo cannot lock people out.
      try { await this.configuration({ ...data, updatedAt: new Date() }); }
      catch (error) { throw new BadRequestException(`Nighty could not reach the identity provider at ${issuer} (${error instanceof Error ? error.message : "no answer"}). Check the tenant or issuer.`); }
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.companySso.upsert({ where: { companyId }, create: { companyId, ...data }, update: data });
      await this.audit.write(tx, { companyId, actorUserId: auth.user.id, action: "SSO_SETTINGS_UPDATED", entityType: "Company", entityId: companyId, metadata,
        after: { provider: data.provider, issuer, clientId: data.clientId, emailDomains, enabled: data.enabled, ssoOnly: data.ssoOnly, autoCreateUsers: data.autoCreateUsers, secretChanged: !!input.clientSecret } });
    });
    return this.settings(auth);
  }

  async remove(auth: AuthenticatedSession, metadata: AuditMetadata) {
    this.assertAdmin(auth);
    await this.prisma.$transaction(async (tx) => {
      await tx.companySso.deleteMany({ where: { companyId: auth.user.companyId } });
      await this.audit.write(tx, { companyId: auth.user.companyId, actorUserId: auth.user.id, action: "SSO_SETTINGS_REMOVED", entityType: "Company", entityId: auth.user.companyId, metadata });
    });
    return this.settings(auth);
  }

  /** Where to send someone who typed their work email; or, for an administrator, a test of the saved connection. */
  async start(email: string | null, testFor: AuthenticatedSession | null = null) {
    const callback = redirectUri();
    if (!callback) throw new BadRequestException("Single sign-on is not available on this server");
    let row;
    if (testFor) {
      this.assertAdmin(testFor);
      row = await this.prisma.companySso.findUnique({ where: { companyId: testFor.user.companyId } });
      if (!row) throw new NotFoundException("Save the single sign-on settings first");
    } else {
      const address = (email ?? "").trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw new BadRequestException("Enter your work email address");
      row = await this.prisma.companySso.findFirst({ where: { enabled: true, emailDomains: { has: domainOf(address) }, company: { status: "ACTIVE" } } });
      if (!row) throw new NotFoundException("Single sign-on is not set up for this email address. Sign in with your username and password.");
      email = address;
    }
    const config = await this.configuration(row);
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    await this.prisma.ssoLoginState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.prisma.ssoLoginState.create({ data: { state, nonce, codeVerifier, companyId: row.companyId, loginHint: email, testOnly: !!testFor, expiresAt: new Date(Date.now() + STATE_MINUTES * 60_000) } });
    const parameters: Record<string, string> = {
      redirect_uri: callback, scope: "openid email profile", state, nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier), code_challenge_method: "S256", prompt: "select_account",
      ...(email ? { login_hint: email } : {}),
      ...(row.provider === "GOOGLE" && row.emailDomains.length === 1 ? { hd: row.emailDomains[0]! } : {}),
    };
    return { redirectUrl: oidc.buildAuthorizationUrl(config, parameters).href };
  }

  /** Finishes a sign-in: checks the provider's answer, finds the person, and opens a session. */
  async callback(query: string, metadata: AuditMetadata) {
    const params = new URLSearchParams(query);
    const stateValue = params.get("state") ?? "";
    if (params.get("error")) throw new SsoFailure("provider", `The identity provider refused the sign-in (${params.get("error_description") ?? params.get("error")}).`);
    const found = stateValue ? await this.prisma.ssoLoginState.findUnique({ where: { state: stateValue } }) : null;
    // Each state works once, so a captured callback address cannot be replayed.
    const used = found ? await this.prisma.ssoLoginState.deleteMany({ where: { state: stateValue } }) : { count: 0 };
    if (!found || used.count !== 1 || found.expiresAt.getTime() < Date.now()) throw new SsoFailure("expired", "This sign-in link has expired or was already used. Start again.");
    const row = await this.prisma.companySso.findUnique({ where: { companyId: found.companyId }, include: { company: { select: { status: true } } } });
    if (!row || (!row.enabled && !found.testOnly)) throw new SsoFailure("disabled", "Single sign-on is turned off for your company.");
    if (row.company.status !== "ACTIVE") throw new SsoFailure("suspended", "This company's access is suspended. Contact your provider.");

    let claims: Record<string, unknown>;
    try {
      const tokens = await oidc.authorizationCodeGrant(await this.configuration(row), new URL(`${redirectUri()}?${query}`), { pkceCodeVerifier: found.codeVerifier, expectedState: found.state, expectedNonce: found.nonce, idTokenExpected: true });
      claims = tokens.claims() as unknown as Record<string, unknown>;
      // The standard lets a client skip the signature for tokens fetched straight from the provider over HTTPS.
      // Nighty checks it anyway against the provider's published keys, as defence in depth.
      await this.verifySignature(await this.configuration(row), tokens.id_token ?? "", row.clientId);
    } catch (error) {
      this.logger.warn(`Single sign-on for company ${row.companyId} failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new SsoFailure("invalid", "The identity provider's answer could not be verified. Start again, or ask your administrator to check the connection.");
    }
    const email = checkIdentity(row.provider, row.emailDomains, claims);
    if (found.testOnly) {
      await this.audit.write(this.prisma, { companyId: row.companyId, action: "SSO_TESTED", entityType: "Company", entityId: row.companyId, after: { email }, metadata });
      return { test: true as const, email };
    }

    let user = await this.prisma.user.findFirst({ where: { email, companyId: row.companyId } });
    if (!user && row.autoCreateUsers) user = await this.createUser(row.companyId, email, String(claims.name ?? email.split("@")[0]), metadata);
    if (!user) throw new SsoFailure("unknown", `There is no Nighty account for ${email}. Ask your administrator to add you.`);
    if (user.status !== "ACTIVE") throw new SsoFailure("disabled-user", "Your Nighty account is disabled. Ask your administrator.");
    const session = await this.auth.createSession(user.id);
    // Single sign-on proves who the person is; a temporary password no longer needs replacing.
    if (user.mustChangePassword || user.lockedUntil) await this.prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: false, failedLoginCount: 0, lockedUntil: null } });
    await this.audit.write(this.prisma, { companyId: row.companyId, actorUserId: user.id, action: "SSO_LOGIN", entityType: "User", entityId: user.id, after: { email, provider: row.provider }, metadata });
    return { test: false as const, session };
  }

  private async createUser(companyId: string, email: string, name: string, metadata: AuditMetadata) {
    const base = email.split("@")[0]!.toLowerCase().replace(/[^a-z0-9._-]/g, "").replace(/^[^a-z0-9]+/, "").slice(0, 60).padEnd(3, "0");
    // The account signs in through the provider; this password is random and never shown.
    const passwordHash = await argon2.hash(randomBytes(32).toString("base64url"), { type: argon2.argon2id });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const username = attempt === 0 ? base : `${base}${attempt + 1}`;
      try {
        const user = await this.prisma.user.create({ data: { companyId, username, displayName: name.slice(0, 160), email, passwordHash, role: "OPERATOR" } });
        await this.audit.write(this.prisma, { companyId, actorUserId: user.id, action: "SSO_USER_CREATED", entityType: "User", entityId: user.id, after: { email, username }, metadata });
        return user;
      } catch (error) {
        if ((error as { code?: string }).code !== "P2002") throw error;
        if (await this.prisma.user.findUnique({ where: { email } })) throw new SsoFailure("taken", `${email} already belongs to an account in another company.`);
      }
    }
    throw new SsoFailure("username", "A username could not be chosen for your account. Ask your administrator to add you.");
  }
}
