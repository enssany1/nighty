import "reflect-metadata";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/database/prisma.service";
import { RetentionScheduler } from "../src/retention/retention.scheduler";
import { SEED_COMPANY_ID, SEED_TEAM_ID } from "./support/seed";

const PASSWORD = "NightyDemo!2026";
// Smallest valid PNG (1x1 transparent pixel).
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082", "hex");

describe("company password rules, lockout, branding and automatic retention (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const username = `rules.${tag}`;
  let userId: string;
  const extraCompany = randomUUID();

  type Client = { cookie: string; csrf: string; body: Record<string, unknown> };
  const signIn = (name: string, password: string) => request(app.getHttpServer()).post("/api/auth/login").send({ username: name, password });
  const login = async (name: string, password = PASSWORD): Promise<Client> => {
    const response = await signIn(name, password).expect(201);
    return { cookie: response.headers["set-cookie"]?.[0] as string, csrf: response.body.csrfToken, body: response.body };
  };
  const get = (client: Client, url: string) => request(app.getHttpServer()).get(url).set("Cookie", client.cookie);
  const send = (client: Client, method: "post" | "patch" | "put" | "delete", url: string, body?: object) =>
    request(app.getHttpServer())[method](url).set("Cookie", client.cookie).set("x-csrf-token", client.csrf).send(body);
  const security = (overrides: object) => ({ sessionIdleMinutes: 30, passwordMinLength: 12, passwordRequireMix: false, passwordHistoryCount: 0, passwordMaxAgeDays: 0, lockoutAttempts: 5, lockoutMinutes: 15, ...overrides });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    prisma = app.get(PrismaService);
    const passwordHash = (await prisma.user.findUniqueOrThrow({ where: { username: "aisha" } })).passwordHash;
    userId = (await prisma.user.create({ data: { companyId: SEED_COMPANY_ID, username, displayName: "Rules Person", passwordHash, role: "OPERATOR", memberships: { create: { teamId: SEED_TEAM_ID, role: "MEMBER" } } } })).id;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.appSetting.deleteMany({ where: { key: { startsWith: `company:${SEED_COMPANY_ID}:` } } });
      await prisma.companyBranding.deleteMany({ where: { companyId: SEED_COMPANY_ID } });
      await prisma.company.update({ where: { id: SEED_COMPANY_ID }, data: { name: "Demo Bank" } });
      await prisma.user.deleteMany({ where: { id: userId } });
      await prisma.company.deleteMany({ where: { id: extraCompany } });
    }
    if (app) await app.close();
  });

  it("validates and saves the company's password and lockout rules", async () => {
    const admin = await login("aisha");
    await send(admin, "patch", "/api/settings/security", security({ lockoutAttempts: 2 })).expect(400);
    await send(admin, "patch", "/api/settings/security", security({ passwordMaxAgeDays: 10 })).expect(400);
    const saved = await send(admin, "patch", "/api/settings/security", security({ passwordMinLength: 16, passwordRequireMix: true, passwordHistoryCount: 2, lockoutAttempts: 3, lockoutMinutes: 10 })).expect(200);
    expect(saved.body).toMatchObject({ passwordMinLength: 16, passwordRequireMix: true, passwordHistoryCount: 2, lockoutAttempts: 3, lockoutMinutes: 10, passwordMaxAgeDays: 0 });
    const person = await login(username);
    const rules = await get(person, "/api/auth/password-rules").expect(200);
    expect(rules.body).toMatchObject({ minLength: 16, requireMix: true, historyCount: 2, maxAgeDays: 0, expiresAt: null });
  });

  it("enforces the rules when a person changes their password, including reuse", async () => {
    let person = await login(username);
    const change = (client: Client, currentPassword: string, newPassword: string) => send(client, "post", "/api/auth/change-password", { currentPassword, newPassword });
    expect((await change(person, PASSWORD, "Short-1a").expect(400)).body.message).toMatch(/at least 16 characters/);
    expect((await change(person, PASSWORD, "only lowercase letters here").expect(400)).body.message).toMatch(/uppercase letter, a digit, a symbol/);
    expect((await change(person, PASSWORD, `Has-${username}-Name-2026`).expect(400)).body.message).toMatch(/username or name/);
    expect((await change(person, PASSWORD, PASSWORD).expect(400)).body.message).toBeDefined();
    await change(person, PASSWORD, "First-new-Password-2026").expect(204);
    person = await login(username, "First-new-Password-2026");
    await change(person, "First-new-Password-2026", "Second-new-Password-2026").expect(204);
    person = await login(username, "Second-new-Password-2026");
    expect((await change(person, "Second-new-Password-2026", "First-new-Password-2026").expect(400)).body.message).toMatch(/last 2 passwords/);
    expect((await change(person, "Second-new-Password-2026", PASSWORD.padEnd(16, "x")).expect(204)));
    await prisma.user.update({ where: { id: userId }, data: { passwordHash: (await prisma.user.findUniqueOrThrow({ where: { username: "aisha" } })).passwordHash } });
  });

  it("locks an account after repeated failures, without revealing which usernames exist", async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await signIn(username, "Wrong-password-0").expect(401)).body.message).toBe("Invalid username or password");
    }
    const locked = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(locked.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);
    expect((await signIn(username, "Wrong-password-0").expect(401)).body.message).toBe("Invalid username or password");
    expect((await signIn(`nobody.${tag}`, PASSWORD).expect(401)).body.message).toBe("Invalid username or password");
    expect((await signIn(username, PASSWORD).expect(423)).body.message).toMatch(/locked after too many failed sign-ins/);

    const admin = await login("aisha");
    const listed = await get(admin, "/api/users").expect(200);
    expect(listed.body.find((user: { id: string }) => user.id === userId).lockedUntil).toEqual(expect.any(String));
    expect((await prisma.auditEvent.count({ where: { action: "USER_LOCKED", entityId: userId, companyId: SEED_COMPANY_ID } }))).toBe(1);
    const unlocked = await send(admin, "post", `/api/users/${userId}/unlock`).expect(201);
    expect(unlocked.body.lockedUntil).toBeNull();
    await login(username);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).failedLoginCount).toBe(0);
  });

  it("asks for a new password once it is older than the company allows, and resets give policy-length passwords", async () => {
    const admin = await login("aisha");
    await send(admin, "patch", "/api/settings/security", security({ passwordMinLength: 24, passwordMaxAgeDays: 30 })).expect(200);
    await prisma.user.update({ where: { id: userId }, data: { passwordChangedAt: new Date(Date.now() - 40 * 86_400_000) } });
    const person = await login(username);
    expect(person.body.mustChangePassword).toBe(true);
    const reset = await send(admin, "post", `/api/users/${userId}/reset-password`).expect(201);
    expect(reset.body.temporaryPassword.length).toBeGreaterThanOrEqual(24);
    await send(admin, "patch", "/api/settings/security", security({})).expect(200);
  });

  it("brands the company with a name, an accessible accent colour and a safe logo", async () => {
    const admin = await login("aisha");
    const operator = await login(username, (await (async () => {
      const reset = await send(admin, "post", `/api/users/${userId}/reset-password`).expect(201);
      return reset.body.temporaryPassword as string;
    })()));
    expect((await send(admin, "put", "/api/branding", { companyName: "Demo Bank", accentColor: "#ffe600" }).expect(400)).body.message).toMatch(/too light/);
    await send(admin, "put", "/api/branding", { companyName: "Demo Bank", accentColor: "green" }).expect(400);
    const saved = await send(admin, "put", "/api/branding", { companyName: `Bank of ${tag}`, accentColor: "#1F4E8C" }).expect(200);
    expect(saved.body).toEqual({ companyName: `Bank of ${tag}`, accentColor: "#1f4e8c", logoVersion: null });
    await send(operator, "put", "/api/branding", { companyName: "Hijacked" }).expect(403);

    const upload = (client: Client, data: Buffer, name: string) => request(app.getHttpServer()).put("/api/branding/logo").set("Cookie", client.cookie).set("x-csrf-token", client.csrf).attach("file", data, name);
    expect((await upload(admin, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "logo.png").expect(400)).body.message).toMatch(/PNG, JPEG or WebP/);
    expect((await upload(admin, Buffer.concat([PNG, Buffer.alloc(300 * 1024)]), "big.png").expect(413)).body.message).toMatch(/256 KB/);
    await upload(operator, PNG, "logo.png").expect(403);
    const withLogo = await upload(admin, PNG, "logo.png").expect(200);
    expect(withLogo.body.logoVersion).toMatch(/^[0-9a-f]{16}$/);

    const branding = await get(operator, "/api/branding").expect(200);
    expect(branding.body).toEqual({ companyName: `Bank of ${tag}`, accentColor: "#1f4e8c", logoVersion: withLogo.body.logoVersion });
    const logo = await get(operator, "/api/branding/logo").expect(200);
    expect(logo.headers["content-type"]).toBe("image/png");
    expect(logo.headers["x-content-type-options"]).toBe("nosniff");
    await get(operator, "/api/branding/logo").set("If-None-Match", logo.headers.etag as string).expect(304);
    const session = await get(operator, "/api/auth/me").expect(200);
    expect(session.body.company.name).toBe(`Bank of ${tag}`);
    expect(await prisma.auditEvent.count({ where: { companyId: SEED_COMPANY_ID, action: { in: ["BRANDING_UPDATED", "BRANDING_LOGO_UPDATED"] } } })).toBeGreaterThanOrEqual(2);
  });

  it("shows branding on the sign-in page only when the installation has a single company", async () => {
    const single = await request(app.getHttpServer()).get("/api/branding/public").expect(200);
    expect(single.body).toMatchObject({ companyName: `Bank of ${tag}`, accentColor: "#1f4e8c" });
    await request(app.getHttpServer()).get("/api/branding/public/logo").expect(200);
    await prisma.company.create({ data: { id: extraCompany, name: `Second customer ${tag}` } });
    const many = await request(app.getHttpServer()).get("/api/branding/public").expect(200);
    expect(many.body).toEqual({});
    await request(app.getHttpServer()).get("/api/branding/public/logo").expect(404);
    await prisma.company.delete({ where: { id: extraCompany } });
    const admin = await login("aisha");
    await send(admin, "delete", "/api/branding/logo").expect(200);
    await get(admin, "/api/branding/logo").expect(404);
  });

  it("runs retention automatically once a day for companies that turn it on", async () => {
    const admin = await login("aisha");
    const scheduler = app.get(RetentionScheduler);
    expect(await scheduler.runDue(new Date())).not.toContain(SEED_COMPANY_ID);
    const saved = await send(admin, "patch", "/api/settings/retention", { retentionDays: 3650, retentionAutomatic: true }).expect(200);
    expect(saved.body.retentionAutomatic).toBe(true);
    const now = new Date();
    expect(await scheduler.runDue(now)).toContain(SEED_COMPANY_ID);
    expect(await scheduler.runDue(new Date(now.getTime() + 60 * 60_000))).not.toContain(SEED_COMPANY_ID);
    expect(await scheduler.runDue(new Date(now.getTime() + 24 * 60 * 60_000))).toContain(SEED_COMPANY_ID);
    expect(await prisma.auditEvent.count({ where: { companyId: SEED_COMPANY_ID, action: "RETENTION_AUTOMATIC_RUN" } })).toBeGreaterThanOrEqual(2);
  });
});
