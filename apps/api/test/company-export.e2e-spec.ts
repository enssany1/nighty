import "reflect-metadata";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import JSZip from "jszip";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/database/prisma.service";
import { SEED_COMPANY_ID } from "./support/seed";

const PASSWORD = "NightyDemo!2026";

/** Owners can download everything their company has, without password hashes or secrets. */
describe("company data export (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const login = async (username: string) => {
    const response = await request(app.getHttpServer()).post("/api/auth/login").send({ username, password: PASSWORD }).expect(201);
    return response.headers["set-cookie"]?.[0] as string;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix("api");
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => { await app.close(); });

  it("gives owners a ZIP of their company's records", async () => {
    const cookie = await login("aisha");
    const response = await request(app.getHttpServer()).get("/api/company/export").set("Cookie", cookie).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => done(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(response.headers["content-type"]).toBe("application/zip");
    const zip = await JSZip.loadAsync(response.body as Buffer);
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(["README.txt", "company.json", "users.json", "teams.json", "entries.json", "audit.json"]));
    const users = await zip.file("users.json")!.async("string");
    expect(users).toContain("aisha");
    expect(users).not.toContain("passwordHash");
    expect(users).not.toContain("$argon2");
    expect(await prisma.auditEvent.count({ where: { companyId: SEED_COMPANY_ID, action: "COMPANY_EXPORTED" } })).toBeGreaterThan(0);
  });

  it("is for owners only", async () => {
    await request(app.getHttpServer()).get("/api/company/export").set("Cookie", await login("marcus")).expect(403);
  });
});
