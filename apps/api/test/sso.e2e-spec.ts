import "reflect-metadata";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/database/prisma.service";
import { MockOidcProvider } from "./support/mock-oidc";
import { SEED_COMPANY_ID } from "./support/seed";

const PASSWORD = "NightyDemo!2026";

describe("single sign-on with OpenID Connect (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const provider = new MockOidcProvider();
  const tag = randomUUID().slice(0, 8);
  const domain = `sso-${tag}.example`;
  const otherCompany = randomUUID();
  let memberId: string;

  type Client = { cookie: string; csrf: string };
  const login = async (username: string): Promise<Client> => {
    const response = await request(app.getHttpServer()).post("/api/auth/login").send({ username, password: PASSWORD }).expect(201);
    return { cookie: response.headers["set-cookie"]?.[0] as string, csrf: response.body.csrfToken };
  };
  const send = (client: Client, method: "post" | "put" | "delete", url: string, body?: object) =>
    request(app.getHttpServer())[method](url).set("Cookie", client.cookie).set("x-csrf-token", client.csrf).send(body);
  const settings = (overrides: object = {}) => ({ provider: "OIDC", issuer: provider.issuer, clientId: provider.clientId, clientSecret: provider.clientSecret, emailDomains: [domain], enabled: true, ssoOnly: false, autoCreateUsers: false, ...overrides });
  const start = async (email: string) => (await request(app.getHttpServer()).post("/api/auth/sso/start").send({ email }).expect(200)).body.redirectUrl as string;
  const finish = (query: string) => request(app.getHttpServer()).get(`/api/auth/sso/callback?${query}`).expect(302);

  beforeAll(async () => {
    await provider.start();
    process.env.PUBLIC_URL = "https://nighty.example.com/nighty";
    process.env.NIGHTY_OIDC_ALLOW_HTTP = "true";
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    prisma = app.get(PrismaService);
    const aisha = await prisma.user.findUniqueOrThrow({ where: { username: "aisha" } });
    memberId = (await prisma.user.create({ data: { companyId: SEED_COMPANY_ID, username: `sso.member.${tag}`, displayName: "SSO Member", email: `member@${domain}`, passwordHash: aisha.passwordHash, role: "OPERATOR", mustChangePassword: true } })).id;
    await prisma.company.create({ data: { id: otherCompany, name: `Other ${tag}`, sso: { create: { provider: "OIDC", issuer: "https://id.other.example", clientId: "x", clientSecretSealed: "v1:a:b:c", emailDomains: [`other-${tag}.example`], enabled: true } } } });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.companySso.deleteMany({ where: { companyId: { in: [SEED_COMPANY_ID, otherCompany] } } });
      await prisma.ssoLoginState.deleteMany({});
      await prisma.user.deleteMany({ where: { email: { endsWith: `@${domain}` } } });
      await prisma.company.deleteMany({ where: { id: otherCompany } });
    }
    delete process.env.PUBLIC_URL; delete process.env.NIGHTY_OIDC_ALLOW_HTTP;
    if (app) await app.close();
    await provider.stop();
  });

  it("lets a company administrator connect a provider, without exposing the secret", async () => {
    const admin = await login("aisha");
    await request(app.getHttpServer()).get("/api/auth/sso/available").expect(200, { available: true });
    await send(admin, "put", "/api/settings/sso", settings({ emailDomains: [`other-${tag}.example`] })).expect(409);
    await send(admin, "put", "/api/settings/sso", settings({ emailDomains: ["gmail.com"] })).expect(400);
    await send(admin, "put", "/api/settings/sso", settings({ issuer: "http://127.0.0.1:1" })).expect(400);
    const saved = await send(admin, "put", "/api/settings/sso", settings()).expect(200);
    expect(saved.body).toMatchObject({ configured: true, enabled: true, emailDomains: [domain], redirectUri: "https://nighty.example.com/nighty/api/auth/sso/callback" });
    expect(JSON.stringify(saved.body)).not.toContain(provider.clientSecret);
    const stored = await prisma.companySso.findUniqueOrThrow({ where: { companyId: SEED_COMPANY_ID } });
    expect(stored.clientSecretSealed).not.toContain(provider.clientSecret);
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: "SSO_SETTINGS_UPDATED", companyId: SEED_COMPANY_ID }, orderBy: { createdAt: "desc" } });
    expect(JSON.stringify(audit)).not.toContain(provider.clientSecret);
    const marcus = await login("marcus");
    await send(marcus, "put", "/api/settings/sso", settings()).expect(403);
  });

  it("signs a person in through the provider and opens their session", async () => {
    const redirect = await start(`Member@${domain.toUpperCase()}`);
    const url = new URL(redirect);
    expect(url.origin + url.pathname).toBe(`${provider.issuer}/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: provider.clientId, response_type: "code", code_challenge_method: "S256", scope: "openid email profile", login_hint: `member@${domain}`, redirect_uri: "https://nighty.example.com/nighty/api/auth/sso/callback" });
    const callback = await finish(provider.authorize(redirect, { email: `member@${domain}`, email_verified: true }));
    expect(callback.headers.location).toBe("https://nighty.example.com/nighty/");
    const cookie = callback.headers["set-cookie"]?.[0] as string;
    expect(cookie).toMatch(/^nighty_session=/);
    const me = await request(app.getHttpServer()).get("/api/auth/me").set("Cookie", cookie).expect(200);
    expect(me.body).toMatchObject({ userId: memberId, mustChangePassword: false });
    expect(await prisma.auditEvent.count({ where: { action: "SSO_LOGIN", entityId: memberId } })).toBe(1);
  });

  it("refuses replayed, forged and tampered answers", async () => {
    const redirect = await start(`member@${domain}`);
    const query = provider.authorize(redirect, { email: `member@${domain}`, email_verified: true });
    expect((await finish(query)).headers.location).toBe("https://nighty.example.com/nighty/");
    expect((await finish(query)).headers.location).toBe("https://nighty.example.com/nighty/?sso_error=expired");
    expect((await finish(`code=abc&state=${"x".repeat(43)}`)).headers.location).toMatch(/sso_error=expired/);
    expect((await finish("error=access_denied&error_description=%3Cb%3Ehello%3C%2Fb%3E")).headers.location).toBe("https://nighty.example.com/nighty/?sso_error=provider");
    for (const tamper of ["wrong-nonce", "wrong-audience", "bad-signature"] as const) {
      provider.tamper = tamper;
      const attempt = await start(`member@${domain}`);
      const result = await finish(provider.authorize(attempt, { email: `member@${domain}`, email_verified: true }));
      expect([tamper, result.headers.location]).toEqual([tamper, "https://nighty.example.com/nighty/?sso_error=invalid"]);
      expect(result.headers["set-cookie"]).toBeUndefined();
    }
    provider.tamper = null;
    const wrongDomain = await start(`member@${domain}`);
    expect((await finish(provider.authorize(wrongDomain, { email: "attacker@evil.example", email_verified: true }))).headers.location).toMatch(/sso_error=domain/);
  });

  it("only signs in people who have an account, unless the company creates accounts on first sign-in", async () => {
    let redirect = await start(`newcomer@${domain}`);
    expect((await finish(provider.authorize(redirect, { email: `newcomer@${domain}`, email_verified: true, name: "New Comer" }))).headers.location).toMatch(/sso_error=unknown/);
    const admin = await login("aisha");
    await send(admin, "put", "/api/settings/sso", settings({ clientSecret: undefined, autoCreateUsers: true })).expect(200);
    redirect = await start(`newcomer@${domain}`);
    const callback = await finish(provider.authorize(redirect, { email: `newcomer@${domain}`, email_verified: true, name: "New Comer" }));
    expect(callback.headers.location).toBe("https://nighty.example.com/nighty/");
    const created = await prisma.user.findUniqueOrThrow({ where: { email: `newcomer@${domain}` }, include: { memberships: true } });
    expect(created).toMatchObject({ companyId: SEED_COMPANY_ID, role: "OPERATOR", displayName: "New Comer", username: "newcomer" });
    expect(created.memberships).toEqual([]);
    await request(app.getHttpServer()).post("/api/auth/sso/start").send({ email: `someone@unknown-${tag}.example` }).expect(404);
  });

  it("can require single sign-on for everyone except owners", async () => {
    const admin = await login("aisha");
    await send(admin, "put", "/api/settings/sso", settings({ clientSecret: undefined, ssoOnly: true })).expect(200);
    const refused = await request(app.getHttpServer()).post("/api/auth/login").send({ username: "marcus", password: PASSWORD }).expect(403);
    expect(refused.body.message).toMatch(/signs in with single sign-on/);
    const owner = await login("aisha");
    await send(owner, "put", "/api/settings/sso", settings({ clientSecret: undefined, ssoOnly: false })).expect(200);
    await login("marcus");
  });

  it("lets an administrator test the connection without signing anyone in", async () => {
    const admin = await login("aisha");
    const { redirectUrl } = (await send(admin, "post", "/api/settings/sso/test").expect(200)).body;
    const callback = await finish(provider.authorize(redirectUrl, { email: `aisha@${domain}`, email_verified: true }));
    expect(callback.headers.location).toBe("https://nighty.example.com/nighty/?sso_test=ok");
    expect(callback.headers["set-cookie"]).toBeUndefined();
    const status = await request(app.getHttpServer()).get("/api/settings/sso").set("Cookie", admin.cookie).expect(200);
    expect(status.body.lastTest).toMatchObject({ email: `aisha@${domain}` });
    await send(admin, "delete", "/api/settings/sso").expect(200);
    await request(app.getHttpServer()).post("/api/auth/sso/start").send({ email: `member@${domain}` }).expect(404);
  });
});
