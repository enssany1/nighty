import "reflect-metadata";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/database/prisma.service";
import { NotificationsService } from "../src/notifications/notifications.service";
import { MAIL_SENDER, TEAMS_SENDER, type MailMessage } from "../src/notifications/senders";
import { SEED_COMPANY_ID } from "./support/seed";

const PASSWORD = "NightyDemo!2026";
const WEBHOOK = "https://prod-12.westeurope.logic.azure.com:443/workflows/abc123/triggers/manual/paths/invoke?sig=SECRET-SIGNATURE";
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

describe("email and Microsoft Teams notifications (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let notifications: NotificationsService;
  const mails: MailMessage[] = [];
  const posts: Array<{ url: string; payload: unknown }> = [];
  let teamsFailures = 0;
  const tag = randomUUID().slice(0, 8);
  const teamId = randomUUID();
  const ids = { day: randomUUID(), first: randomUUID(), second: randomUUID(), firstDefinition: randomUUID(), secondDefinition: randomUUID(), member: randomUUID(), lead: randomUUID() };

  type Client = { cookie: string; csrf: string };
  const login = async (username: string): Promise<Client> => {
    const response = await request(app.getHttpServer()).post("/api/auth/login").send({ username, password: PASSWORD }).expect(201);
    return { cookie: response.headers["set-cookie"]?.[0] as string, csrf: response.body.csrfToken };
  };
  const get = (client: Client, url: string) => request(app.getHttpServer()).get(url).set("Cookie", client.cookie);
  const send = (client: Client, method: "post" | "patch" | "put" | "delete", url: string, body?: object) =>
    request(app.getHttpServer())[method](url).set("Cookie", client.cookie).set("x-csrf-token", client.csrf).send(body);
  const base = `/api/teams/${teamId}/notifications`;

  beforeAll(async () => {
    process.env.PUBLIC_URL = "https://nighty.example.com/nighty";
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_SENDER).useValue({ configured: true, async send(message: MailMessage) { mails.push(message); } })
      .overrideProvider(TEAMS_SENDER).useValue({ async post(url: string, payload: unknown) { if (teamsFailures > 0) { teamsFailures -= 1; throw new Error("Microsoft Teams answered 502"); } posts.push({ url, payload }); } })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    prisma = app.get(PrismaService);
    notifications = app.get(NotificationsService);
    const aisha = await prisma.user.findUniqueOrThrow({ where: { username: "aisha" } });
    await prisma.team.create({ data: { id: teamId, companyId: SEED_COMPANY_ID, name: `Alerts ${tag}`, timezone: "UTC", dayRollover: "MANUAL" } });
    await prisma.shiftDefinition.createMany({ data: [
      { id: ids.firstDefinition, teamId, name: "Day", startMinute: 0, endMinute: 720, position: 1 },
      { id: ids.secondDefinition, teamId, name: "Night", startMinute: 720, endMinute: 0, position: 2 },
    ] });
    await prisma.user.createMany({ data: [
      { id: ids.member, companyId: SEED_COMPANY_ID, username: `alerts.member.${tag}`, displayName: "Night Member", passwordHash: aisha.passwordHash, role: "OPERATOR" },
      { id: ids.lead, companyId: SEED_COMPANY_ID, username: `alerts.lead.${tag}`, displayName: "Alerts Lead", passwordHash: aisha.passwordHash, role: "OPERATOR" },
    ] });
    await prisma.teamMembership.createMany({ data: [{ teamId, userId: ids.member, role: "MEMBER" }, { teamId, userId: ids.lead, role: "LEAD" }, { teamId, userId: aisha.id, role: "LEAD" }] });
    await prisma.operationalDay.create({ data: { id: ids.day, teamId, operationalDate: new Date("2026-11-18T00:00:00Z"), boundaryMinute: 0, shiftInstances: { create: [
      { id: ids.first, definitionId: ids.firstDefinition, nameSnapshot: "Day", startMinuteSnapshot: 0, endMinuteSnapshot: 720, positionSnapshot: 1, status: "ACTIVE", openedAt: new Date(), assignmentSnapshots: { create: [{ userId: aisha.id }] } },
      { id: ids.second, definitionId: ids.secondDefinition, nameSnapshot: "Night", startMinuteSnapshot: 720, endMinuteSnapshot: 0, positionSnapshot: 2, status: "UPCOMING", assignmentSnapshots: { create: [{ userId: ids.member }] } },
    ] } } });
    await prisma.entry.createMany({ data: [
      { shiftInstanceId: ids.first, authorId: aisha.id, type: "FOLLOW", followStatus: "OPEN", editorDocument: doc(`Call the card vendor <script>${tag}</script>`), plainText: `Call the card vendor <script>${tag}</script>`, createdAt: new Date(Date.now() - 3 * 86_400_000) },
      { shiftInstanceId: ids.first, authorId: aisha.id, type: "UPDATE", editorDocument: doc(`Quiet day ${tag}`), plainText: `Quiet day ${tag}` },
    ] });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.notification.deleteMany({ where: { teamId } });
      await prisma.followTransfer.deleteMany({ where: { fromShiftInstance: { operationalDay: { teamId } } } });
      await prisma.operationalDay.deleteMany({ where: { teamId } });
      await prisma.entry.deleteMany({ where: { plainText: { contains: tag } } });
      await prisma.shiftDefinition.deleteMany({ where: { teamId } });
      await prisma.team.deleteMany({ where: { id: teamId } });
      await prisma.user.deleteMany({ where: { id: { in: [ids.member, ids.lead] } } });
      await prisma.user.update({ where: { username: "aisha" }, data: { email: null } });
    }
    delete process.env.PUBLIC_URL;
    if (app) await app.close();
  });

  it("stores email addresses in lower case, keeps them unique and validates them", async () => {
    const admin = await login("aisha");
    const mine = await send(admin, "patch", "/api/profile", { displayName: "Aisha Rahman", email: `  Aisha.${tag}@Example.COM ` }).expect(200);
    expect(mine.body.email).toBe(`aisha.${tag}@example.com`);
    await send(admin, "patch", `/api/users/${ids.member}`, { email: "not-an-address" }).expect(400);
    expect((await send(admin, "patch", `/api/users/${ids.member}`, { email: `AISHA.${tag}@example.com` }).expect(409)).body.message).toMatch(/already uses this email/);
    await send(admin, "patch", `/api/users/${ids.member}`, { email: `member.${tag}@example.com` }).expect(200);
    await send(admin, "patch", `/api/users/${ids.lead}`, { email: `lead.${tag}@example.com` }).expect(200);
    const cleared = await send(admin, "patch", `/api/users/${ids.lead}`, { email: "" }).expect(200);
    expect(cleared.body.email).toBeNull();
    await send(admin, "patch", `/api/users/${ids.lead}`, { email: `lead.${tag}@example.com` }).expect(200);
  });

  it("lets only the team's leads and company administrators manage its notifications", async () => {
    const member = await login(`alerts.member.${tag}`);
    await get(member, base).expect(403);
    const lead = await login(`alerts.lead.${tag}`);
    const settings = await get(lead, base).expect(200);
    expect(settings.body).toMatchObject({ emailConfigured: true, teamsWebhook: null, teamsOnHandover: true, emailIncomingShift: false, membersWithoutEmail: 0 });
    await get(lead, `/api/teams/${randomUUID()}/notifications`).expect(404);
  });

  it("accepts only Microsoft webhook addresses and stores them encrypted", async () => {
    const lead = await login(`alerts.lead.${tag}`);
    for (const url of ["http://prod-12.westeurope.logic.azure.com/workflows/x", "https://evil.example.com/webhook", "https://169.254.169.254/latest/meta-data", "https://user:pw@prod-1.logic.azure.com/x", "https://prod-1.logic.azure.com:8443/x", "https://logic.azure.com.evil.io/x"]) {
      await send(lead, "put", `${base}/teams-webhook`, { url }).expect(400);
    }
    const saved = await send(lead, "put", `${base}/teams-webhook`, { url: WEBHOOK }).expect(200);
    expect(saved.body.teamsWebhook).toMatch(/^prod-12\.westeurope\.logic\.azure\.com …/);
    expect(JSON.stringify(saved.body)).not.toContain("SECRET-SIGNATURE");
    const stored = await prisma.teamNotificationSettings.findUniqueOrThrow({ where: { teamId } });
    expect(stored.teamsWebhookSecret).not.toContain("SECRET-SIGNATURE");
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: "TEAMS_WEBHOOK_SET", entityId: teamId } });
    expect(JSON.stringify(audit)).not.toContain("SECRET-SIGNATURE");
  });

  it("sends a test message to the channel and to the person asking", async () => {
    const admin = await login("aisha");
    const log = await send(admin, "post", `${base}/test`).expect(201);
    expect(log.body.filter((row: { event: string; status: string }) => row.event === "TEST" && row.status === "SENT")).toHaveLength(2);
    expect(posts.at(-1)!.url).toBe(WEBHOOK);
    expect(mails.at(-1)).toMatchObject({ to: `aisha.${tag}@example.com`, subject: expect.stringContaining("notifications are working") });
  });

  it("queues a handover summary for the channel, the incoming shift and the leads, and delivers it", async () => {
    const admin = await login("aisha");
    await send(admin, "put", base, { emailIncomingShift: true, emailLeads: true }).expect(200);
    const switched = await send(admin, "post", "/api/auth/team", { teamId }).expect(201);
    const inTeam = { ...admin, csrf: switched.body.csrfToken };
    posts.length = 0; mails.length = 0;
    await send(inTeam, "post", `/api/shift-instances/${ids.first}/handover`).expect(201);

    const queued = await prisma.notification.findMany({ where: { teamId, event: "HANDOVER" }, orderBy: { recipient: "asc" } });
    expect(queued.map((row) => `${row.channel}:${row.recipient}`)).toEqual([`EMAIL:aisha.${tag}@example.com`, `EMAIL:lead.${tag}@example.com`, `EMAIL:member.${tag}@example.com`, "TEAMS:teams"]);
    expect(queued.every((row) => row.status === "PENDING")).toBe(true);
    expect(await notifications.deliverDue()).toBe(4);

    const card = JSON.stringify(posts[0]!.payload);
    expect(card).toContain("Day handed over to Night");
    expect(card).toContain(`Call the card vendor <script>${tag}</script>`);
    expect(card).toContain("https://nighty.example.com/nighty");
    const memberMail = mails.find((mail) => mail.to === `member.${tag}@example.com`)!;
    expect(memberMail.subject).toBe(`[Alerts ${tag}] Day handed over to Night · 1 open Follow`);
    expect(memberMail.html).toContain(`&lt;script&gt;${tag}&lt;/script&gt;`);
    expect(memberMail.html).not.toContain("<script>");
    expect(memberMail.text).toContain("Updates: 1");
    expect(await notifications.deliverDue()).toBe(0);
  });

  it("retries failed deliveries with growing waits and gives up after five attempts", async () => {
    const lead = await login(`alerts.lead.${tag}`);
    teamsFailures = 1;
    await send(lead, "post", `${base}/test`).expect(201);
    let row = await prisma.notification.findFirstOrThrow({ where: { teamId, event: "TEST", channel: "TEAMS" }, orderBy: { createdAt: "desc" } });
    expect(row).toMatchObject({ status: "PENDING", attempts: 1, lastError: "Microsoft Teams answered 502" });
    const now = Date.now();
    expect(await notifications.deliverDue(new Date(now))).toBe(0);
    expect(await notifications.deliverDue(new Date(now + 2 * 60_000))).toBe(1);
    row = await prisma.notification.findUniqueOrThrow({ where: { id: row.id } });
    expect(row).toMatchObject({ status: "SENT", attempts: 2, lastError: null });

    teamsFailures = 99;
    await send(lead, "post", `${base}/test`).expect(201);
    const failing = await prisma.notification.findFirstOrThrow({ where: { teamId, event: "TEST", channel: "TEAMS", status: "PENDING" } });
    for (let minutes = 2; minutes <= 300; minutes += 20) await notifications.deliverDue(new Date(now + minutes * 60_000));
    expect(await prisma.notification.findUniqueOrThrow({ where: { id: failing.id } })).toMatchObject({ status: "FAILED", attempts: 5 });
    teamsFailures = 0;
    const log = await get(lead, `${base}/log`).expect(200);
    expect(log.body[0]).toMatchObject({ status: expect.any(String), recipient: expect.any(String) });
    expect(log.body[0].payload).toBeUndefined();
  });

  it("sends a daily reminder of old open Follows once, at the team's chosen hour", async () => {
    const lead = await login(`alerts.lead.${tag}`);
    const now = new Date();
    await send(lead, "put", base, { digestEnabled: true, digestHour: now.getUTCHours(), digestMinDays: 2 }).expect(200);
    const first = await notifications.queueDigests(now);
    expect(first.length).toBe(3);
    const digest = await prisma.notification.findFirstOrThrow({ where: { id: { in: first }, channel: "TEAMS" } });
    expect(digest.subject).toBe(`[Alerts ${tag}] 1 Follow open for 2+ days`);
    expect(await notifications.queueDigests(new Date(now.getTime() + 60_000))).toEqual([]);
    await send(lead, "put", base, { digestHour: (now.getUTCHours() + 1) % 24 }).expect(200);
    await send(lead, "delete", `${base}/teams-webhook`).expect(200);
    expect((await get(lead, base).expect(200)).body.teamsWebhook).toBeNull();
  });
});
