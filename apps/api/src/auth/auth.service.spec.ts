import * as argon2 from "argon2";
import { UnauthorizedException } from "@nestjs/common";
import { AuthService } from "./auth.service";

const now = new Date("2026-11-14T12:00:00.000Z");

const transactionClient = { user: { update: jest.fn() }, auditEvent: { create: jest.fn() } };

function repository(user: Record<string, unknown> | null) {
  return {
    user: {
      findUnique: jest.fn().mockResolvedValue(user && { companyId: "company", passwordChangedAt: now, failedLoginCount: 0, lockedUntil: null, mustChangePassword: false, ...user }),
      update: jest.fn().mockResolvedValue({ failedLoginCount: 1 }),
    },
    session: {
      create: jest.fn(async ({ data }) => ({ id: "session-id", ...data })),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    teamMembership: { findMany: jest.fn().mockResolvedValue([]) },
    companySso: { findUnique: jest.fn().mockResolvedValue(null) },
    team: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (operations) => typeof operations === "function" ? operations(transactionClient) : Promise.all(operations)),
  };
}

const settings = { securityPolicy: jest.fn().mockResolvedValue({ passwordMinLength: 12, passwordRequireMix: false, passwordHistoryCount: 0, passwordMaxAgeDays: 0, lockoutAttempts: 5, lockoutMinutes: 15 }) };
const audit = { write: jest.fn() };

describe("AuthService", () => {
  it("verifies Argon2id, rotates sessions, and persists only digests", async () => {
    const passwordHash = await argon2.hash("CorrectHorse!2026", { type: argon2.argon2id });
    const prisma = repository({
      id: "user-id", username: "aisha", displayName: "Aisha", passwordHash,
      role: "ADMIN", status: "ACTIVE", mustChangePassword: false, passwordChangedAt: now, failedLoginCount: 0, lockedUntil: null, companyId: "company", company: { id: "company", name: "Company", status: "ACTIVE" },
    });
    const service = new AuthService(prisma as never, settings as never, audit as never, () => now);

    const result = await service.login("Aisha", "CorrectHorse!2026");

    expect(prisma.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "user-id", revokedAt: null },
    }));
    const data = prisma.session.create.mock.calls[0]![0].data;
    expect(data.tokenDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(data.csrfDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(data)).not.toContain(result.sessionToken);
    expect(JSON.stringify(data)).not.toContain(result.csrfToken);
    expect(data.expiresAt.toISOString()).toBe("2026-11-14T12:30:00.000Z");
  });

  it("uses one generic error for unknown, wrong-password, and disabled users", async () => {
    const cases = [
      repository(null),
      repository({ id: "u", passwordHash: await argon2.hash("Different!2026"), status: "ACTIVE" }),
      repository({ id: "u", passwordHash: await argon2.hash("CorrectHorse!2026"), status: "DISABLED" }),
    ];
    for (const prisma of cases) {
      const service = new AuthService(prisma as never, settings as never, audit as never, () => now);
      await expect(service.login("someone", "CorrectHorse!2026")).rejects.toEqual(
        new UnauthorizedException("Invalid username or password"),
      );
    }
  });

  it("revokes an expired session without extending it", async () => {
    const prisma = repository(null);
    prisma.session.findUnique.mockResolvedValue({
      id: "session-id", tokenDigest: "a".repeat(64), csrfDigest: "b".repeat(64),
      lastActivityAt: new Date("2026-11-14T11:29:59.999Z"),
      expiresAt: new Date("2026-11-14T12:00:00.000Z"), revokedAt: null,
      user: { id: "u", displayName: "A", role: "OPERATOR", status: "ACTIVE", mustChangePassword: false, companyId: "company", company: { id: "company", name: "Company", status: "ACTIVE" } },
    });
    const service = new AuthService(prisma as never, settings as never, audit as never, () => now);

    await expect(service.authenticate("raw-token")).rejects.toThrow(UnauthorizedException);
    expect(prisma.session.update).toHaveBeenCalledWith({
      where: { id: "session-id" }, data: { revokedAt: now },
    });
    expect(prisma.session.update).not.toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ expiresAt: expect.any(Date) }),
    }));
  });

  it("slides an active session and validates its CSRF digest", async () => {
    const prisma = repository(null);
    const { createHash } = await import("node:crypto");
    prisma.session.findUnique.mockResolvedValue({
      id: "session-id", tokenDigest: "a".repeat(64),
      csrfDigest: createHash("sha256").update("csrf-value").digest("hex"),
      lastActivityAt: new Date("2026-11-14T11:59:00.000Z"),
      expiresAt: new Date("2026-11-14T12:29:00.000Z"), revokedAt: null,
      user: { id: "u", displayName: "A", role: "OPERATOR", status: "ACTIVE", mustChangePassword: false, companyId: "company", company: { id: "company", name: "Company", status: "ACTIVE" } },
    });
    const service = new AuthService(prisma as never, settings as never, audit as never, () => now);

    const session = await service.authenticate("raw-token");
    expect(session.expiresAt.toISOString()).toBe("2026-11-14T12:30:00.000Z");
    expect(prisma.session.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { lastActivityAt: now, expiresAt: new Date("2026-11-14T12:30:00.000Z") },
    }));
    expect(service.verifyCsrf(session, "csrf-value")).toBe(true);
    expect(service.verifyCsrf(session, "wrong")).toBe(false);
  });

  it("refuses sign-in and sessions of a suspended company", async () => {
    const passwordHash = await argon2.hash("CorrectHorse!2026", { type: argon2.argon2id });
    const prisma = repository({ id: "user-id", passwordHash, status: "ACTIVE", company: { id: "company", name: "Company", status: "SUSPENDED" } });
    const service = new AuthService(prisma as never, settings as never, audit as never, () => now);
    await expect(service.login("aisha", "CorrectHorse!2026")).rejects.toThrow(/suspended/);
    expect(prisma.session.create).not.toHaveBeenCalled();
    prisma.session.findUnique.mockResolvedValue({
      id: "session-id", tokenDigest: "a".repeat(64), csrfDigest: "b".repeat(64),
      lastActivityAt: new Date("2026-11-14T11:59:00.000Z"), expiresAt: new Date("2026-11-14T12:29:00.000Z"), revokedAt: null,
      user: { id: "u", displayName: "A", role: "OWNER", status: "ACTIVE", mustChangePassword: false, companyId: "company", company: { id: "company", name: "Company", status: "SUSPENDED" } },
    });
    await expect(service.authenticate("raw-token")).rejects.toThrow(UnauthorizedException);
  });

  describe("sign-in lockout and password expiry", () => {
    const strictPolicy = { passwordMinLength: 12, passwordRequireMix: false, passwordHistoryCount: 0, passwordMaxAgeDays: 90, lockoutAttempts: 3, lockoutMinutes: 15 };
    const strictSettings = { securityPolicy: jest.fn().mockResolvedValue(strictPolicy) };

    it("locks the account on the attempt that reaches the company's limit", async () => {
      const prisma = repository({ id: "u", passwordHash: await argon2.hash("CorrectHorse!2026"), status: "ACTIVE", company: { id: "company", name: "Company", status: "ACTIVE" } });
      prisma.user.update.mockResolvedValue({ failedLoginCount: 3 });
      const auditWrite = { write: jest.fn() };
      const service = new AuthService(prisma as never, strictSettings as never, auditWrite as never, () => now);
      await expect(service.login("someone", "Wrong-password-1")).rejects.toEqual(new UnauthorizedException("Invalid username or password"));
      expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: { failedLoginCount: { increment: 1 } } }));
      expect(transactionClient.user.update).toHaveBeenCalledWith({ where: { id: "u" }, data: { failedLoginCount: 0, lockedUntil: new Date("2026-11-14T12:15:00.000Z") } });
      expect(auditWrite.write).toHaveBeenCalledWith(transactionClient, expect.objectContaining({ action: "USER_LOCKED", companyId: "company" }));
    });

    it("tells only someone with the right password that the account is locked", async () => {
      const lockedUntil = new Date("2026-11-14T12:10:00.000Z");
      const prisma = repository({ id: "u", passwordHash: await argon2.hash("CorrectHorse!2026"), status: "ACTIVE", lockedUntil, company: { id: "company", name: "Company", status: "ACTIVE" } });
      const service = new AuthService(prisma as never, strictSettings as never, audit as never, () => now);
      await expect(service.login("someone", "Wrong-password-1")).rejects.toEqual(new UnauthorizedException("Invalid username or password"));
      await expect(service.login("someone", "CorrectHorse!2026")).rejects.toThrow(/locked after too many failed sign-ins. Try again in 10 minutes/);
      expect(prisma.session.create).not.toHaveBeenCalled();
    });

    it("asks for a new password once the company's maximum age has passed", async () => {
      const prisma = repository({ id: "u", passwordHash: await argon2.hash("CorrectHorse!2026"), status: "ACTIVE", passwordChangedAt: new Date("2026-08-01T00:00:00.000Z"), company: { id: "company", name: "Company", status: "ACTIVE" } });
      const service = new AuthService(prisma as never, strictSettings as never, audit as never, () => now);
      await service.login("someone", "CorrectHorse!2026");
      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: "u" }, data: { failedLoginCount: 0, lockedUntil: null, mustChangePassword: true } });
    });
  });
});
