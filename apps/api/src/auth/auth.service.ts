import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Optional, UnauthorizedException } from "@nestjs/common";
import * as argon2 from "argon2";
import { PrismaService } from "../database/prisma.service";
import { UserStatus } from "../generated/prisma/enums";
import { isCompanyAdmin, isTeamAdmin } from "../common/tenancy";
import type { ActiveTeam, AuthenticatedSession } from "./auth.types";
import { SettingsService } from "../settings/settings.service";
import { AuditService } from "../audit/audit.service";
import { passwordExpiry, passwordProblems } from "./password-policy";

export const AUTH_CLOCK = Symbol("AUTH_CLOCK");
export const SESSION_IDLE_MILLISECONDS = 30 * 60 * 1000;
const INVALID_CREDENTIALS = "Invalid username or password";
const DUMMY_PASSWORD = "Nighty timing equalization value";

type Clock = () => Date;

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function randomSecret(): string {
  return randomBytes(32).toString("base64url");
}

function constantTimeDigestEquals(expectedHex: string, candidate: string): boolean {
  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(digest(candidate), "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

@Injectable()
export class AuthService {
  private readonly dummyHash = argon2.hash(DUMMY_PASSWORD, { type: argon2.argon2id });

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Optional() @Inject(AUTH_CLOCK) private readonly clock: Clock = () => new Date(),
  ) {}

  async login(username: string, password: string) {
    const normalizedUsername = username.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { username: normalizedUsername }, include: { company: true } });
    const candidateHash = user?.passwordHash ?? await this.dummyHash;
    let passwordValid = false;
    try {
      passwordValid = await argon2.verify(candidateHash, password);
    } catch {
      passwordValid = false;
    }
    const now = this.clock();
    if (!user || user.status !== UserStatus.ACTIVE) throw new UnauthorizedException(INVALID_CREDENTIALS);
    const policy = await this.settings.securityPolicy(user.companyId);
    const locked = user.lockedUntil !== null && user.lockedUntil.getTime() > now.getTime();
    if (locked) {
      // Only someone who knows the password learns that the account is locked, so the message never confirms a username.
      if (!passwordValid) throw new UnauthorizedException(INVALID_CREDENTIALS);
      const minutes = Math.max(1, Math.ceil((user.lockedUntil!.getTime() - now.getTime()) / 60_000));
      throw new HttpException(`This account is locked after too many failed sign-ins. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or ask an administrator to unlock it.`, HttpStatus.LOCKED);
    }
    if (!passwordValid) {
      await this.recordFailure(user.id, user.companyId, policy.lockoutAttempts, policy.lockoutMinutes, now);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    if (user.company.status !== "ACTIVE") throw new UnauthorizedException("This company's access is suspended.");
    const sso = await this.prisma.companySso.findUnique({ where: { companyId: user.companyId }, select: { enabled: true, ssoOnly: true } });
    // Owners keep their password so a broken single sign-on connection cannot lock the company out.
    if (sso?.enabled && sso.ssoOnly && user.role !== "OWNER") throw new ForbiddenException("Your company signs in with single sign-on. Choose \"Sign in with single sign-on\" and enter your work email.");
    const expiry = passwordExpiry(user.passwordChangedAt, policy.passwordMaxAgeDays);
    const expired = expiry !== null && expiry.getTime() <= now.getTime();
    if (user.failedLoginCount > 0 || user.lockedUntil !== null || (expired && !user.mustChangePassword)) {
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, ...(expired ? { mustChangePassword: true } : {}) } });
    }

    return { ...(await this.createSession(user.id, now)), user };
  }

  /** Starts a session for someone already verified (by password or single sign-on), ending their other sessions. */
  async createSession(userId: string, now: Date = this.clock()) {
    const expiresAt = new Date(now.getTime() + SESSION_IDLE_MILLISECONDS);
    const sessionToken = randomSecret();
    const csrfToken = randomSecret();
    await this.prisma.$transaction([
      this.prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      }),
      this.prisma.session.create({
        data: {
          userId,
          tokenDigest: digest(sessionToken),
          csrfDigest: digest(csrfToken),
          lastActivityAt: now,
          expiresAt,
        },
      }),
    ]);

    return { sessionToken, csrfToken, expiresAt };
  }

  async authenticate(sessionToken: string): Promise<AuthenticatedSession> {
    const session = await this.prisma.session.findUnique({
      where: { tokenDigest: digest(sessionToken) },
      include: { user: { include: { company: true } } },
    });
    const now = this.clock();
    const companyOpen = session?.user.company.status === "ACTIVE";
    if (!session || session.revokedAt || session.user.status !== UserStatus.ACTIVE || !companyOpen) {
      throw new UnauthorizedException("Authentication required");
    }
    const idleExpired = now.getTime() - session.lastActivityAt.getTime() >= SESSION_IDLE_MILLISECONDS;
    if (idleExpired || now.getTime() >= session.expiresAt.getTime()) {
      await this.prisma.session.update({ where: { id: session.id }, data: { revokedAt: now } });
      throw new UnauthorizedException("Authentication required");
    }

    const expiresAt = new Date(now.getTime() + SESSION_IDLE_MILLISECONDS);
    await this.prisma.session.update({
      where: { id: session.id },
      data: { lastActivityAt: now, expiresAt },
    });
    const team = await this.resolveTeam(session.user.id, session.user.companyId, session.user.role, session.activeTeamId);
    const companyAdmin = isCompanyAdmin(session.user.role);
    const teamAdmin = team !== null && isTeamAdmin(session.user.role, team.role);
    return {
      sessionId: session.id,
      csrfDigest: session.csrfDigest,
      expiresAt,
      user: {
        id: session.user.id,
        displayName: session.user.displayName,
        role: session.user.role,
        mustChangePassword: session.user.mustChangePassword,
        companyId: session.user.companyId,
      },
      company: { id: session.user.company.id, name: session.user.company.name },
      team,
      companyAdmin,
      teamAdmin,
      writerRole: teamAdmin ? "ADMIN" : "OPERATOR",
    };
  }

  /** Teams the person can open: their own memberships, and every team of the company for company administrators. */
  async accessibleTeams(userId: string, companyId: string, role: string) {
    const memberships = await this.prisma.teamMembership.findMany({
      where: { userId, team: { companyId } }, include: { team: true }, orderBy: { team: { name: "asc" } },
    });
    const teams = memberships.map((membership) => ({ id: membership.team.id, name: membership.team.name, timezone: membership.team.timezone, role: membership.role as ActiveTeam["role"] }));
    if (isCompanyAdmin(role)) {
      const others = await this.prisma.team.findMany({
        where: { companyId, id: { notIn: teams.map((team) => team.id) } }, orderBy: { name: "asc" },
      });
      teams.push(...others.map((team) => ({ id: team.id, name: team.name, timezone: team.timezone, role: null })));
      teams.sort((left, right) => left.name.localeCompare(right.name));
    }
    return teams;
  }

  private async resolveTeam(userId: string, companyId: string, role: string, activeTeamId: string | null): Promise<ActiveTeam | null> {
    const teams = await this.accessibleTeams(userId, companyId, role);
    return teams.find((team) => team.id === activeTeamId) ?? teams[0] ?? null;
  }

  /** Makes another team the active one for this session, if the person may open it. */
  async switchTeam(sessionId: string, userId: string, companyId: string, role: string, teamId: string) {
    const teams = await this.accessibleTeams(userId, companyId, role);
    const team = teams.find((item) => item.id === teamId);
    if (!team) throw new ForbiddenException("You cannot open this team");
    await this.prisma.session.update({ where: { id: sessionId }, data: { activeTeamId: team.id } });
    return team;
  }

  verifyCsrf(session: AuthenticatedSession, csrfToken: string): boolean {
    return constantTimeDigestEquals(session.csrfDigest, csrfToken);
  }

  async rotateCsrf(sessionId: string): Promise<string> {
    const csrfToken = randomSecret();
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { csrfDigest: digest(csrfToken) },
    });
    return csrfToken;
  }

  async logout(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: this.clock() },
    });
  }

  /** Counts a wrong password and locks the account once the company's limit is reached. */
  private async recordFailure(userId: string, companyId: string, attempts: number, minutes: number, now: Date) {
    const updated = await this.prisma.user.update({ where: { id: userId }, data: { failedLoginCount: { increment: 1 } }, select: { failedLoginCount: true } });
    if (attempts === 0 || updated.failedLoginCount < attempts) return;
    const lockedUntil = new Date(now.getTime() + minutes * 60_000);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { failedLoginCount: 0, lockedUntil } });
      await this.audit.write(tx, { companyId, action: "USER_LOCKED", entityType: "User", entityId: userId, after: { lockedUntil: lockedUntil.toISOString(), failedAttempts: updated.failedLoginCount } });
    });
  }

  /** The rules a person's new password must meet, for the change-password screen. */
  async passwordRules(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { companyId: true, passwordChangedAt: true } });
    const policy = await this.settings.securityPolicy(user.companyId);
    return {
      minLength: policy.passwordMinLength, requireMix: policy.passwordRequireMix, historyCount: policy.passwordHistoryCount,
      maxAgeDays: policy.passwordMaxAgeDays, expiresAt: passwordExpiry(user.passwordChangedAt, policy.passwordMaxAgeDays)?.toISOString() ?? null,
    };
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { passwordHistory: { orderBy: { createdAt: "desc" }, take: 24 } } });
    if (!user || !await argon2.verify(user.passwordHash, currentPassword)) {
      throw new UnauthorizedException("Current password is incorrect");
    }
    const policy = await this.settings.securityPolicy(user.companyId);
    const problems = passwordProblems(newPassword, policy, { username: user.username, displayName: user.displayName });
    if (await argon2.verify(user.passwordHash, newPassword)) problems.push("Choose a password different from your current one.");
    else if (policy.passwordHistoryCount > 0) {
      for (const old of user.passwordHistory.slice(0, policy.passwordHistoryCount)) {
        if (await argon2.verify(old.passwordHash, newPassword).catch(() => false)) { problems.push(`Do not reuse any of your last ${policy.passwordHistoryCount} passwords.`); break; }
      }
    }
    if (problems.length) throw new BadRequestException(problems.join(" "));
    const now = this.clock();
    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    await this.prisma.$transaction(async (tx) => {
      await tx.passwordHistory.create({ data: { userId, passwordHash: user.passwordHash, createdAt: now } });
      const keep = await tx.passwordHistory.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 24, select: { id: true } });
      await tx.passwordHistory.deleteMany({ where: { userId, id: { notIn: keep.map((row) => row.id) } } });
      await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: false, passwordChangedAt: now, failedLoginCount: 0, lockedUntil: null } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    });
  }
}
