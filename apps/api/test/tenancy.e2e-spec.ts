import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/database/prisma.service";
import { attachmentRoot } from "../src/common/storage/local-storage";
import { SEED_COMPANY_ID, SEED_TEAM_ID } from "./support/seed";

const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const PASSWORD = "NightyDemo!2026";

/**
 * Proves that one company never sees another company's data, and that inside a company
 * people only reach the teams they belong to, with the rights of their role there.
 */
describe("companies and teams isolation (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const ids = {
    otherCompany: randomUUID(), otherTeam: randomUUID(), otherShift: randomUUID(), otherDay: randomUUID(), otherInstance: randomUUID(),
    otherEntry: randomUUID(), otherTag: randomUUID(), otherPost: randomUUID(), otherAttachment: randomUUID(), bob: randomUUID(),
    secondTeam: randomUUID(), secondShift: randomUUID(), secondDay: randomUUID(), secondInstance: randomUUID(),
    member: randomUUID(), lead: randomUUID(), viewer: randomUUID(),
  };
  const createdTeamIds: string[] = [];
  let ownEntryId: string;
  let ownShiftId: string;
  let today: string;

  type Client = { cookie: string; csrf: string; body: Record<string, unknown> };
  const login = async (username: string): Promise<Client> => {
    const response = await request(app.getHttpServer()).post("/api/auth/login").send({ username, password: PASSWORD }).expect(201);
    return { cookie: response.headers["set-cookie"]?.[0] as string, csrf: response.body.csrfToken, body: response.body };
  };
  const get = (client: Client, url: string) => request(app.getHttpServer()).get(url).set("Cookie", client.cookie);
  const send = (client: Client, method: "post" | "patch" | "put" | "delete", url: string, body?: object) =>
    request(app.getHttpServer())[method](url).set("Cookie", client.cookie).set("x-csrf-token", client.csrf).send(body);

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    prisma = app.get(PrismaService);
    const passwordHash = (await prisma.user.findUniqueOrThrow({ where: { username: "aisha" } })).passwordHash;
    const ownActive = await prisma.shiftInstance.findFirstOrThrow({ where: { status: "ACTIVE", operationalDay: { teamId: SEED_TEAM_ID } }, include: { operationalDay: true, entries: true } });
    ownShiftId = ownActive.id;
    today = ownActive.operationalDay.operationalDate.toISOString().slice(0, 10);
    // Any entry of the seeded team; earlier suites may have handed the seeded shift over to an empty one.
    ownEntryId = ownActive.entries[0]?.id ?? (await prisma.entry.findFirstOrThrow({ where: { shiftInstance: { operationalDay: { teamId: SEED_TEAM_ID } } } })).id;
    const dayDate = ownActive.operationalDay.operationalDate;

    // Another company with its own team, day, entry, Tag, post and attachment.
    await prisma.company.create({ data: { id: ids.otherCompany, name: `Other company ${tag}` } });
    await prisma.team.create({ data: { id: ids.otherTeam, companyId: ids.otherCompany, name: "Other NOC", timezone: "UTC" } });
    await prisma.user.create({ data: { id: ids.bob, companyId: ids.otherCompany, username: `bob.${tag}`, displayName: "Bob Other", passwordHash, role: "OWNER",
      memberships: { create: { teamId: ids.otherTeam, role: "LEAD" } } } });
    await prisma.shiftDefinition.create({ data: { id: ids.otherShift, teamId: ids.otherTeam, name: "All day", startMinute: 0, endMinute: 1439, position: 1 } });
    await prisma.operationalDay.create({ data: { id: ids.otherDay, teamId: ids.otherTeam, operationalDate: dayDate, boundaryMinute: 0,
      shiftInstances: { create: { id: ids.otherInstance, definitionId: ids.otherShift, nameSnapshot: "All day", startMinuteSnapshot: 0, endMinuteSnapshot: 1439, positionSnapshot: 1, status: "ACTIVE", openedAt: new Date(),
        assignmentSnapshots: { create: { userId: ids.bob } },
        entries: { create: { id: ids.otherEntry, authorId: ids.bob, type: "UPDATE", editorDocument: doc(`secret of other company ${tag}`), plainText: `secret of other company ${tag}` } } } } } });
    await prisma.tag.create({ data: { id: ids.otherTag, teamId: ids.otherTeam, name: `other-${tag}`, position: 1,
      posts: { create: { id: ids.otherPost, authorId: ids.bob, editorDocument: doc("other post"), plainText: "other post" } } } });
    const bytes = Buffer.from(`other attachment ${tag}`);
    const storageKey = createHash("sha256").update(`${tag}-key`).digest("hex");
    await mkdir(attachmentRoot(), { recursive: true });
    await writeFile(path.join(attachmentRoot(), storageKey), bytes);
    await prisma.attachment.create({ data: { id: ids.otherAttachment, storageKey, originalName: "other.txt", mimeType: "text/plain", byteSize: BigInt(bytes.length),
      sha256: createHash("sha256").update(bytes).digest("hex"), disposition: "ATTACHMENT", entryId: ids.otherEntry, uploadedById: ids.bob } });
    await prisma.auditEvent.create({ data: { actorUserId: ids.bob, action: `OTHER_COMPANY_EVENT_${tag}`, entityType: "Test", entityId: tag } });

    // A second team in the seed company, with a member, a lead and a viewer of the first team.
    await prisma.team.create({ data: { id: ids.secondTeam, companyId: SEED_COMPANY_ID, name: `Second ${tag}`, timezone: "UTC" } });
    await prisma.shiftDefinition.create({ data: { id: ids.secondShift, teamId: ids.secondTeam, name: "All day", startMinute: 0, endMinute: 1439, position: 1 } });
    await prisma.operationalDay.create({ data: { id: ids.secondDay, teamId: ids.secondTeam, operationalDate: dayDate, boundaryMinute: 0,
      shiftInstances: { create: { id: ids.secondInstance, definitionId: ids.secondShift, nameSnapshot: "All day", startMinuteSnapshot: 0, endMinuteSnapshot: 1439, positionSnapshot: 1, status: "ACTIVE", openedAt: new Date() } } } });
    await prisma.user.createMany({ data: [
      { id: ids.member, companyId: SEED_COMPANY_ID, username: `member.${tag}`, displayName: "Second Member", passwordHash, role: "OPERATOR" },
      { id: ids.lead, companyId: SEED_COMPANY_ID, username: `lead.${tag}`, displayName: "Second Lead", passwordHash, role: "OPERATOR" },
      { id: ids.viewer, companyId: SEED_COMPANY_ID, username: `viewer.${tag}`, displayName: "First Viewer", passwordHash, role: "OPERATOR" },
    ] });
    await prisma.teamMembership.createMany({ data: [
      { teamId: ids.secondTeam, userId: ids.member, role: "MEMBER" },
      { teamId: ids.secondTeam, userId: ids.lead, role: "LEAD" },
      { teamId: SEED_TEAM_ID, userId: ids.viewer, role: "VIEWER" },
    ] });
  });

  afterAll(async () => {
    if (prisma) {
      const teams = [ids.otherTeam, ids.secondTeam, ...createdTeamIds];
      await prisma.operationalDay.deleteMany({ where: { teamId: { in: teams } } });
      await prisma.attachment.deleteMany({ where: { id: ids.otherAttachment } });
      await prisma.tagPost.deleteMany({ where: { tag: { teamId: { in: teams } } } });
      await prisma.tag.deleteMany({ where: { teamId: { in: teams } } });
      await prisma.shiftDefinition.deleteMany({ where: { teamId: { in: teams } } });
      const users = [ids.bob, ids.member, ids.lead, ids.viewer];
      await prisma.entry.deleteMany({ where: { authorId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.team.deleteMany({ where: { id: { in: teams } } });
      await prisma.company.deleteMany({ where: { id: ids.otherCompany } });
    }
    if (app) await app.close();
  });

  it("keeps another company's data out of every read and write", async () => {
    const aisha = await login("aisha");
    expect(aisha.body).toMatchObject({ company: { id: SEED_COMPANY_ID }, team: { id: SEED_TEAM_ID } });
    expect((aisha.body.teams as Array<{ id: string }>).map((team) => team.id)).not.toContain(ids.otherTeam);

    const canvas = await get(aisha, `/api/canvas/${today}`).expect(200);
    expect(JSON.stringify(canvas.body)).not.toContain(tag);
    const teams = await get(aisha, "/api/teams").expect(200);
    expect(teams.body.map((team: { id: string }) => team.id)).toEqual(expect.arrayContaining([SEED_TEAM_ID, ids.secondTeam]));
    expect(teams.body.map((team: { id: string }) => team.id)).not.toContain(ids.otherTeam);

    await send(aisha, "post", "/api/auth/team", { teamId: ids.otherTeam }).expect(403);
    await send(aisha, "patch", `/api/entries/${ids.otherEntry}`, { type: "UPDATE", editorDocument: doc("taken over"), plainText: "taken over" }).expect(404);
    await get(aisha, `/api/entries/${ids.otherEntry}/history`).expect(404);
    await send(aisha, "post", `/api/shift-instances/${ids.otherInstance}/entries`, { type: "UPDATE", editorDocument: doc("planted"), plainText: "planted" }).expect(404);
    await send(aisha, "post", `/api/shift-instances/${ids.otherInstance}/handover`).expect(404);
    await get(aisha, `/api/tags/${ids.otherTag}/posts`).expect(404);
    await send(aisha, "post", `/api/tags/${ids.otherTag}/posts`, { editorDocument: doc("planted") }).expect(404);
    await get(aisha, `/api/attachments/${ids.otherAttachment}/download`).expect(404);
    const search = await get(aisha, `/api/search?q=${encodeURIComponent(`secret of other company ${tag}`)}`).expect(200);
    expect(search.body.items).toEqual([]);
    const users = await get(aisha, "/api/users").expect(200);
    expect(users.body.map((user: { id: string }) => user.id)).not.toContain(ids.bob);
    await send(aisha, "patch", `/api/users/${ids.bob}`, { status: "DISABLED" }).expect(404);
    await send(aisha, "post", `/api/users/${ids.bob}/reset-password`).expect(404);
    await send(aisha, "put", `/api/teams/${ids.otherTeam}/members/${ids.member}`, { role: "LEAD" }).expect(404);
    await send(aisha, "put", `/api/teams/${SEED_TEAM_ID}/members/${ids.bob}`, { role: "MEMBER" }).expect(404);
    const audit = await get(aisha, "/api/audit?take=100").expect(200);
    expect(JSON.stringify(audit.body)).not.toContain(`OTHER_COMPANY_EVENT_${tag}`);

    expect((await prisma.entry.findUniqueOrThrow({ where: { id: ids.otherEntry } })).plainText).toBe(`secret of other company ${tag}`);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: ids.bob } })).toMatchObject({ status: "ACTIVE" });
    expect(await prisma.teamMembership.count({ where: { teamId: SEED_TEAM_ID, userId: ids.bob } })).toBe(0);
  });

  it("keeps each company's settings to itself", async () => {
    const aisha = await login("aisha");
    const bob = await login(`bob.${tag}`);
    await send(bob, "patch", "/api/settings/general", { applicationName: `Other name ${tag}`, subtitle: "Other", timezone: "UTC",
      dateFormat: "DD MMM YYYY", timeFormat: "24-hour", defaultLanding: "current-operational-day" }).expect(200);
    const mine = await get(aisha, "/api/settings").expect(200);
    expect(mine.body.general.applicationName).not.toBe(`Other name ${tag}`);
    const theirs = await get(bob, "/api/settings").expect(200);
    expect(theirs.body.general.applicationName).toBe(`Other name ${tag}`);
    await prisma.appSetting.deleteMany({ where: { key: { startsWith: `company:${ids.otherCompany}:` } } });
  });

  it("limits a member to their own team", async () => {
    const member = await login(`member.${tag}`);
    expect(member.body).toMatchObject({ team: { id: ids.secondTeam, role: "MEMBER" }, teamAdmin: false, companyAdmin: false });
    expect((member.body.teams as unknown[]).length).toBe(1);
    const canvas = await get(member, `/api/canvas/${today}`).expect(200);
    expect(canvas.body.shifts.map((shift: { id: string }) => shift.id)).toEqual([ids.secondInstance]);
    await send(member, "post", "/api/auth/team", { teamId: SEED_TEAM_ID }).expect(403);
    await send(member, "patch", `/api/entries/${ownEntryId}`, { type: "UPDATE", editorDocument: doc("from the wrong team"), plainText: "from the wrong team" }).expect(404);
    await send(member, "post", `/api/shift-instances/${ownShiftId}/entries`, { type: "UPDATE", editorDocument: doc("planted"), plainText: "planted" }).expect(404);
    await get(member, "/api/users").expect(403);
    await send(member, "patch", `/api/teams/${ids.secondTeam}`, { name: "Renamed" }).expect(403);
    const teams = await get(member, "/api/teams").expect(200);
    expect(teams.body.map((team: { id: string }) => team.id)).toEqual([ids.secondTeam]);
  });

  it("lets a lead manage their team and nothing more", async () => {
    const lead = await login(`lead.${tag}`);
    expect(lead.body).toMatchObject({ team: { id: ids.secondTeam, role: "LEAD" }, teamAdmin: true, companyAdmin: false });
    await send(lead, "patch", `/api/teams/${ids.secondTeam}`, { timezone: "Asia/Dubai", dayRollover: "MANUAL" }).expect(200);
    await send(lead, "patch", `/api/teams/${ids.secondTeam}`, { timezone: "Mars/Olympus" }).expect(400);
    const candidates = await get(lead, `/api/teams/${ids.secondTeam}/candidates`).expect(200);
    const candidateIds = candidates.body.map((user: { id: string }) => user.id);
    expect(candidateIds).toContain(ids.viewer);
    expect(candidateIds).not.toContain(ids.member);
    expect(candidateIds).not.toContain(ids.bob);
    await get(lead, `/api/teams/${SEED_TEAM_ID}/candidates`).expect(403);
    await send(lead, "put", `/api/teams/${ids.secondTeam}/members/${ids.viewer}`, { role: "VIEWER" }).expect(200);
    await send(lead, "delete", `/api/teams/${ids.secondTeam}/members/${ids.viewer}`).expect(204);
    await send(lead, "patch", `/api/teams/${SEED_TEAM_ID}`, { name: "Hijacked" }).expect(403);
    await send(lead, "put", `/api/teams/${SEED_TEAM_ID}/members/${ids.lead}`, { role: "LEAD" }).expect(403);
    await send(lead, "post", "/api/teams", { name: `Not allowed ${tag}` }).expect(403);
    const created = await send(lead, "post", "/api/shifts", { name: "Lead extra", startMinute: 1380, endMinute: 60, active: true });
    expect(created.status).toBe(201);
    expect(await prisma.shiftDefinition.count({ where: { teamId: ids.secondTeam, name: "Lead extra" } })).toBe(1);
    expect(await prisma.shiftDefinition.count({ where: { teamId: SEED_TEAM_ID, name: "Lead extra" } })).toBe(0);
    expect(await prisma.team.findUniqueOrThrow({ where: { id: SEED_TEAM_ID } })).toMatchObject({ name: "Operations" });
  });

  it("lets a viewer read the team but not change it", async () => {
    const viewer = await login(`viewer.${tag}`);
    expect(viewer.body).toMatchObject({ team: { id: SEED_TEAM_ID, role: "VIEWER" } });
    await get(viewer, `/api/canvas/${today}`).expect(200);
    await send(viewer, "post", `/api/shift-instances/${ownShiftId}/entries`, { type: "UPDATE", editorDocument: doc("viewer write"), plainText: "viewer write" }).expect(403);
    await send(viewer, "post", `/api/shift-instances/${ownShiftId}/handover`).expect(403);
    await send(viewer, "patch", "/api/profile", { displayName: "First Viewer Renamed" }).expect(200);
    await send(viewer, "post", "/api/auth/logout").expect(204);
  });

  it("creates a team that opens today's day and can be switched to", async () => {
    const aisha = await login("aisha");
    const created = await send(aisha, "post", "/api/teams", { name: `Created ${tag}`, timezone: "Asia/Muscat", template: "TWO_SHIFTS" }).expect(201);
    createdTeamIds.push(created.body.id);
    await send(aisha, "post", "/api/teams", { name: `Created ${tag}` }).expect(409);
    const switched = await send(aisha, "post", "/api/auth/team", { teamId: created.body.id }).expect(201);
    expect(switched.body).toMatchObject({ team: { id: created.body.id, role: "LEAD" } });
    const next = { ...aisha, csrf: switched.body.csrfToken };
    const current = await get(next, "/api/operational-days/current").expect(200);
    const canvas = await get(next, `/api/canvas/${current.body.operationalDate}`).expect(200);
    expect(canvas.body.shifts.map((shift: { name: string }) => shift.name)).toEqual(["Day", "Night"]);
    expect(canvas.body.shifts.filter((shift: { status: string }) => shift.status === "ACTIVE")).toHaveLength(1);
    const back = await send(next, "post", "/api/auth/team", { teamId: SEED_TEAM_ID }).expect(201);
    expect(back.body.team.id).toBe(SEED_TEAM_ID);
  });

  it("refuses everyone in a suspended company", async () => {
    const bob = await login(`bob.${tag}`);
    await prisma.company.update({ where: { id: ids.otherCompany }, data: { status: "SUSPENDED" } });
    await get(bob, "/api/auth/me").expect(401);
    await request(app.getHttpServer()).post("/api/auth/login").send({ username: `bob.${tag}`, password: PASSWORD }).expect(401);
  });
});
