import "reflect-metadata";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/database/prisma.service";
import { SEED_COMPANY_ID, SEED_TEAM_ID } from "./support/seed";

const PASSWORD = "NightyDemo!2026";
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const binary = (response: request.Response, callback: (error: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(chunk));
  response.on("end", () => callback(null, Buffer.concat(chunks)));
};

describe("reports and exports (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const otherTeam = randomUUID();
  const viewerId = randomUUID();
  let today: string;
  let transferId: string | null = null;

  type Client = { cookie: string; csrf: string };
  const login = async (username: string): Promise<Client> => {
    const response = await request(app.getHttpServer()).post("/api/auth/login").send({ username, password: PASSWORD }).expect(201);
    return { cookie: response.headers["set-cookie"]?.[0] as string, csrf: response.body.csrfToken };
  };
  const get = (client: Client, url: string) => request(app.getHttpServer()).get(url).set("Cookie", client.cookie);
  const download = (client: Client, url: string) => get(client, url).buffer(true).parse(binary);

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    prisma = app.get(PrismaService);
    const active = await prisma.shiftInstance.findFirstOrThrow({ where: { status: "ACTIVE", operationalDay: { teamId: SEED_TEAM_ID } }, include: { operationalDay: true } });
    today = active.operationalDay.operationalDate.toISOString().slice(0, 10);
    const aisha = await prisma.user.findUniqueOrThrow({ where: { username: "aisha" } });
    // A Follow raised in another shift of the day and carried into the active one, as a Handover would.
    const earlier = await prisma.shiftInstance.findFirstOrThrow({ where: { operationalDayId: active.operationalDayId, id: { not: active.id } } });
    const carriedFollow = await prisma.entry.create({ data: { shiftInstanceId: earlier.id, authorId: aisha.id, type: "FOLLOW", followStatus: "OPEN", editorDocument: doc(`Carried follow ${tag}`), plainText: `Carried follow ${tag}` } });
    transferId = (await prisma.followTransfer.create({ data: { sourceEntryId: carriedFollow.id, fromShiftInstanceId: earlier.id, toShiftInstanceId: active.id } })).id;
    await prisma.entry.createMany({ data: [
      { shiftInstanceId: active.id, authorId: aisha.id, type: "FOLLOW", followStatus: "OPEN", editorDocument: doc(`=HYPERLINK("http://evil.example","x") ${tag}`), plainText: `=HYPERLINK("http://evil.example","x") ${tag}` },
      { shiftInstanceId: active.id, authorId: aisha.id, type: "FOLLOW", followStatus: "OPEN", editorDocument: doc(`متابعة انقطاع الشبكة ${tag}`), plainText: `متابعة انقطاع الشبكة ${tag}` },
      { shiftInstanceId: active.id, authorId: aisha.id, type: "UPDATE", editorDocument: doc(`Routine update ${tag}`), plainText: `Routine update ${tag}` },
    ] });
    // A second team whose Follow must stay out of the first team's report.
    await prisma.team.create({ data: { id: otherTeam, companyId: SEED_COMPANY_ID, name: `Reports other ${tag}`, timezone: "UTC",
      shiftDefinitions: { create: { name: "All day", startMinute: 0, endMinute: 1439, position: 1 } } } });
    const definition = await prisma.shiftDefinition.findFirstOrThrow({ where: { teamId: otherTeam } });
    await prisma.operationalDay.create({ data: { teamId: otherTeam, operationalDate: active.operationalDay.operationalDate, boundaryMinute: 0,
      shiftInstances: { create: { definitionId: definition.id, nameSnapshot: "All day", startMinuteSnapshot: 0, endMinuteSnapshot: 1439, positionSnapshot: 1, status: "ACTIVE", openedAt: new Date(),
        entries: { create: { authorId: aisha.id, type: "FOLLOW", followStatus: "OPEN", editorDocument: doc(`Other team secret ${tag}`), plainText: `Other team secret ${tag}` } } } } } });
    await prisma.user.create({ data: { id: viewerId, companyId: SEED_COMPANY_ID, username: `reports.viewer.${tag}`, displayName: "Report Viewer", passwordHash: aisha.passwordHash, role: "OPERATOR", memberships: { create: { teamId: SEED_TEAM_ID, role: "VIEWER" } } } });
  });

  afterAll(async () => {
    if (prisma) {
      if (transferId) await prisma.followTransfer.deleteMany({ where: { id: transferId } });
      await prisma.entry.deleteMany({ where: { plainText: { contains: tag } } });
      await prisma.operationalDay.deleteMany({ where: { teamId: otherTeam } });
      await prisma.shiftDefinition.deleteMany({ where: { teamId: otherTeam } });
      await prisma.team.deleteMany({ where: { id: otherTeam } });
      await prisma.user.deleteMany({ where: { id: viewerId } });
    }
    if (app) await app.close();
  });

  it("lists the active team's open Follows, including carried-over ones, and nothing from other teams", async () => {
    const viewer = await login(`reports.viewer.${tag}`);
    const report = await get(viewer, "/api/reports/open-follows").expect(200);
    expect(report.body).toMatchObject({ title: "Open Follows", scope: "Operations" });
    const texts = report.body.rows.map((row: { text: string }) => row.text);
    expect(texts).toEqual(expect.arrayContaining([expect.stringContaining(`HYPERLINK`), expect.stringContaining("متابعة")]));
    expect(texts.join("\n")).not.toContain("Other team secret");
    expect(transferId).not.toBeNull();
    const carried = report.body.rows.find((row: { text: string }) => row.text === `Carried follow ${tag}`);
    expect(carried).toMatchObject({ team: "Operations", raisedBy: expect.any(String), daysOpen: expect.any(Number), handovers: 1, nowIn: expect.stringContaining(today) });
    await get(viewer, "/api/reports/open-follows?scope=company").expect(403);
    await get(viewer, "/api/reports/open-follows?format=docx").expect(400);
  });

  it("lets a company administrator report on every team", async () => {
    const admin = await login("aisha");
    const report = await get(admin, "/api/reports/open-follows?scope=company").expect(200);
    expect(report.body.scope).toBe("All teams in Demo Bank");
    expect(report.body.rows.map((row: { text: string }) => row.text).join("\n")).toContain(`Other team secret ${tag}`);
  });

  it("exports open Follows to Excel with formula-like text kept as text, and records the export", async () => {
    const admin = await login("aisha");
    const before = await prisma.auditEvent.count({ where: { action: "REPORT_EXPORTED", companyId: SEED_COMPANY_ID } });
    const response = await download(admin, "/api/reports/open-follows?format=xlsx").expect(200);
    expect(response.headers["content-type"]).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(response.headers["content-disposition"]).toMatch(/attachment; filename="open-follows-operations-\d{4}-\d{2}-\d{2}\.xlsx"/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.body as never);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Open Follows", "About"]);
    const sheet = workbook.getWorksheet("Open Follows")!;
    expect(sheet.getRow(1).values).toEqual([undefined, "Team", "Follow", "Raised by", "Raised", "In shift", "Days open", "Handovers", "Now in"]);
    const cells: ExcelJS.Cell[] = [];
    sheet.eachRow((row, number) => { if (number > 1) cells.push(row.getCell(2)); });
    const injected = cells.find((cell) => String(cell.value).includes("HYPERLINK"))!;
    expect(injected.type).toBe(ExcelJS.ValueType.String);
    expect(cells.some((cell) => String(cell.value).includes("متابعة انقطاع الشبكة"))).toBe(true);
    expect(workbook.getWorksheet("About")!.getCell("B2").value).toBe("Demo Bank");
    expect(await prisma.auditEvent.count({ where: { action: "REPORT_EXPORTED", companyId: SEED_COMPANY_ID } })).toBe(before + 1);
    await get(admin, "/api/reports/open-follows").expect(200);
    expect(await prisma.auditEvent.count({ where: { action: "REPORT_EXPORTED", companyId: SEED_COMPANY_ID } })).toBe(before + 1);
  });

  it("exports a PDF even when entries contain characters the PDF font cannot draw", async () => {
    const admin = await login("aisha");
    const response = await download(admin, "/api/reports/open-follows?format=pdf").expect(200);
    expect(response.headers["content-type"]).toBe("application/pdf");
    const pdf = response.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1500);
    // Arabic Follows are drawn with an embedded Arabic font instead of being left out.
    expect(pdf.toString("latin1")).toMatch(/NotoSansArabic/);
  });

  it("reports handover activity for a period, with validation of the dates", async () => {
    const admin = await login("aisha");
    await get(admin, "/api/reports/handovers?from=2026-02-30&to=2026-03-01").expect(400);
    await get(admin, "/api/reports/handovers?from=2026-03-02&to=2026-03-01").expect(400);
    await get(admin, "/api/reports/handovers?from=2026-01-01&to=2026-06-30").expect(400);
    const report = await get(admin, `/api/reports/handovers?from=${today}&to=${today}`).expect(200);
    expect(report.body).toMatchObject({ title: "Handover activity", from: today, to: today });
    const active = report.body.shifts.find((shift: { status: string }) => shift.status === "Active");
    expect(active).toMatchObject({ team: "Operations", date: today, updates: expect.any(Number), followsRaised: expect.any(Number) });
    expect(active.followsRaised).toBeGreaterThanOrEqual(2);
    expect(report.body.entries.some((entry: { text: string; type: string }) => entry.text === `Routine update ${tag}` && entry.type === "Update")).toBe(true);
    expect(report.body.shifts.some((shift: { team: string }) => shift.team !== "Operations")).toBe(false);

    const xlsx = await download(admin, `/api/reports/handovers?from=${today}&to=${today}&format=xlsx&scope=company`).expect(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx.body as never);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Shifts", "Entries", "About"]);
    const teams = new Set<string>();
    workbook.getWorksheet("Shifts")!.eachRow((row, number) => { if (number > 1) teams.add(String(row.getCell(1).value)); });
    expect(teams).toEqual(new Set(["Operations", `Reports other ${tag}`]));
    const pdf = await download(admin, `/api/reports/handovers?from=${today}&to=${today}&format=pdf`).expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
  });
});
