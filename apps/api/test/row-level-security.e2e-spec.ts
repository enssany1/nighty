import "reflect-metadata";
import { randomUUID } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { AppModule } from "../src/app.module";
import { APP_ROLE, appRolePassword, PrismaService } from "../src/database/prisma.service";
import { currentTenant, runAsCompany, runAsSystem } from "../src/database/tenant-context";
import { TenantPool } from "../src/database/tenant-pool";
import { SEED_COMPANY_ID } from "./support/seed";

/**
 * Row-level security: even a query with no company filter at all only returns the signed-in company's rows,
 * because PostgreSQL itself refuses the rest.
 */
describe("row-level security (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const otherCompanyId = randomUUID();
  const otherTeamId = randomUUID();

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    prisma = app.get(PrismaService);
    await runAsSystem(async () => {
      await prisma.company.create({ data: { id: otherCompanyId, name: `RLS other ${otherCompanyId.slice(0, 6)}` } });
      await prisma.team.create({ data: { id: otherTeamId, companyId: otherCompanyId, name: "Hidden team", timezone: "UTC" } });
      await prisma.tag.create({ data: { teamId: otherTeamId, name: "hidden-tag", position: 1 } });
    });
  });

  afterAll(async () => {
    await runAsSystem(async () => {
      await prisma.tag.deleteMany({ where: { teamId: otherTeamId } });
      await prisma.team.deleteMany({ where: { companyId: otherCompanyId } });
      await prisma.company.deleteMany({ where: { id: otherCompanyId } });
    });
    await app.close();
  });

  it("runs the application as a database role that owns nothing and cannot bypass the policies", async () => {
    const [role] = await prisma.$queryRaw<Array<{ user: string; superuser: boolean; bypass: boolean }>>`
      SELECT current_user AS "user", r.rolsuper AS superuser, r.rolbypassrls AS bypass FROM pg_roles r WHERE r.rolname = current_user`;
    expect(role).toEqual({ user: APP_ROLE, superuser: false, bypass: false });
  });

  it("shows a company only its own rows, even without a company filter in the query", async () => {
    const teams = await runAsCompany(SEED_COMPANY_ID, () => prisma.team.findMany());
    expect(teams.length).toBeGreaterThan(0);
    expect(teams.every((team) => team.companyId === SEED_COMPANY_ID)).toBe(true);
    const companies = await runAsCompany(SEED_COMPANY_ID, () => prisma.company.findMany());
    expect(companies.map((company) => company.id)).toEqual([SEED_COMPANY_ID]);
    const tags = await runAsCompany(SEED_COMPANY_ID, () => prisma.$queryRaw<Array<{ name: string }>>`SELECT name FROM "Tag"`);
    expect(tags.map((tag) => tag.name)).not.toContain("hidden-tag");
    // The other company sees its own team and nothing of the first.
    const other = await runAsCompany(otherCompanyId, () => prisma.team.findMany());
    expect(other.map((team) => team.id)).toEqual([otherTeamId]);
    expect(await runAsCompany(otherCompanyId, () => prisma.user.count())).toBe(0);
    expect(await runAsCompany(otherCompanyId, () => prisma.entry.count())).toBe(0);
  });

  it("refuses to change or create another company's rows", async () => {
    const renamed = await runAsCompany(SEED_COMPANY_ID, () => prisma.team.updateMany({ where: { id: otherTeamId }, data: { name: "Taken over" } }));
    expect(renamed.count).toBe(0);
    const removed = await runAsCompany(SEED_COMPANY_ID, () => prisma.tag.deleteMany({ where: { teamId: otherTeamId } }));
    expect(removed.count).toBe(0);
    await expect(runAsCompany(SEED_COMPANY_ID, () => prisma.team.create({ data: { companyId: otherCompanyId, name: "Planted", timezone: "UTC" } })))
      .rejects.toThrow(/row-level security|violates/i);
    // Transactions get the same treatment.
    const inside = await runAsCompany(SEED_COMPANY_ID, () => prisma.$transaction(async (tx) => tx.team.count({ where: { companyId: otherCompanyId } })));
    expect(inside).toBe(0);
  });

  it("lets system work see everything", async () => {
    const all = await runAsSystem(() => prisma.team.count({ where: { id: otherTeamId } }));
    expect(all).toBe(1);
  });

  it("shows nothing to a connection that never says who it is", async () => {
    const url = new URL(process.env.DATABASE_URL!);
    url.username = APP_ROLE;
    url.password = appRolePassword(process.env.DATABASE_URL!);
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    try {
      const { rows } = await client.query('SELECT count(*)::int AS count FROM "User"');
      expect(rows[0].count).toBe(0);
    } finally {
      await client.end();
    }
  });

  it("keeps a signed-in request to its company", async () => {
    const login = await request(app.getHttpServer()).post("/api/auth/login").send({ username: "aisha", password: "NightyDemo!2026" }).expect(201);
    const cookie = login.headers["set-cookie"]?.[0] as string;
    // Record which tenant every database connection was handed out for during the request.
    const seen: string[] = [];
    const connect = TenantPool.prototype.connect;
    const spy = jest.spyOn(TenantPool.prototype, "connect").mockImplementation(function (this: TenantPool, ...args: unknown[]) {
      const tenant = currentTenant();
      seen.push(tenant.mode === "company" ? `company:${tenant.companyId}` : "system");
      return (connect as (...input: unknown[]) => unknown).apply(this, args) as never;
    });
    let teams: request.Response;
    try {
      teams = await request(app.getHttpServer()).get("/api/teams").set("Cookie", cookie).expect(200);
    } finally {
      spy.mockRestore();
    }
    expect(JSON.stringify(teams.body)).not.toContain("Hidden team");
    // Reading the session is system work; everything the handler does runs as the caller's company.
    expect(seen[0]).toBe("system");
    expect(seen.at(-1)).toBe(`company:${SEED_COMPANY_ID}`);
  });
});
