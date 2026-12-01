import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import * as argon2 from "argon2";
import { Prisma, type TeamRole, type UserRole, type UserStatus } from "../generated/prisma/client";
import { PrismaService } from "../database/prisma.service";
import type { CreateUserRequestDto, UpdateUserRequestDto } from "../common/dto/contracts";
import { SettingsService } from "../settings/settings.service";
import { temporaryPassword } from "../auth/password-policy";

export function normalizeUsername(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(normalized)) {
    throw new BadRequestException("Username must use 3-80 letters, numbers, dots, underscores, or hyphens");
  }
  return normalized;
}


const userInclude = { shiftAssignments: true, memberships: { include: { team: { select: { id: true, name: true } } } } } as const;
type UserWithAssignments = Prisma.UserGetPayload<{ include: typeof userInclude }>;

function publicUser(user: UserWithAssignments) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    status: user.status,
    shiftIds: user.shiftAssignments.map((assignment) => assignment.shiftDefinitionId),
    email: user.email,
    mustChangePassword: user.mustChangePassword,
    lockedUntil: user.lockedUntil && user.lockedUntil.getTime() > Date.now() ? user.lockedUntil.toISOString() : null,
    teams: user.memberships
      .map((membership) => ({ teamId: membership.team.id, name: membership.team.name, role: membership.role }))
      .sort((left, right) => left.name.localeCompare(right.name)),
  };
}

const ADMIN_ROLES: UserRole[] = ["OWNER", "ADMIN"];

/** Email addresses are unique across the installation, because single sign-on will match people by them. */
function emailConflict(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return new ConflictException("Another person already uses this email address");
  return error;
}

/** Only an owner may hand out or take away the owner role. */
function assertRoleChangeAllowed(actorRole: UserRole, from: UserRole | null, to: UserRole | undefined) {
  if (to === undefined || to === from) return;
  if ((to === "OWNER" || from === "OWNER") && actorRole !== "OWNER") throw new ForbiddenException("Only a company owner can change who is an owner");
}

async function assertCompanyShifts(tx: Prisma.TransactionClient, companyId: string, shiftIds: string[]) {
  if (!shiftIds.length) return;
  const count = await tx.shiftDefinition.count({ where: { id: { in: shiftIds }, team: { companyId } } });
  if (count !== new Set(shiftIds).size) throw new BadRequestException("Unknown shift");
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(SettingsService) private readonly settings?: SettingsService,
  ) {}

  /** A one-time password long enough for the company's rules. */
  private async oneTimePassword(companyId: string) {
    const policy = await this.settings?.securityPolicy(companyId);
    return temporaryPassword(policy?.passwordMinLength ?? 12);
  }

  /** People on the active team, for mentions. */
  listTeam(teamId: string) {
    return this.prisma.user.findMany({
      where: { status: "ACTIVE", memberships: { some: { teamId } } },
      orderBy: { displayName: "asc" },
      select: { id: true, displayName: true },
    });
  }

  async list(companyId: string) {
    const users = await this.prisma.user.findMany({ where: { companyId }, include: userInclude, orderBy: [{ status: "asc" }, { displayName: "asc" }] });
    return users.map(publicUser);
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: userInclude });
    if (!user) throw new NotFoundException("User not found");
    return publicUser(user);
  }

  async createUser(companyId: string, teamId: string | null, actorUserId: string, actorRole: UserRole, input: CreateUserRequestDto) {
    assertRoleChangeAllowed(actorRole, null, input.role as UserRole);
    const username = normalizeUsername(input.username);
    const password = await this.oneTimePassword(companyId);
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        await assertCompanyShifts(tx, companyId, input.shiftIds);
        const created = await tx.user.create({
          data: {
            companyId,
            username,
            displayName: input.displayName.trim(),
            ...(input.email ? { email: input.email } : {}),
            role: input.role as UserRole,
            passwordHash,
            mustChangePassword: true,
            shiftAssignments: { create: [...new Set(input.shiftIds)].map((shiftDefinitionId) => ({ shiftDefinitionId })) },
            ...(teamId ? { memberships: { create: { teamId, role: (input.teamRole ?? "MEMBER") as TeamRole } } } : {}),
          },
          include: userInclude,
        });
        const safe = publicUser(created);
        await tx.auditEvent.create({ data: { actorUserId, action: "USER_CREATED", entityType: "User", entityId: created.id, after: safe } });
        return safe;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return { user, temporaryPassword: password };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ConflictException(String((error.meta as { target?: unknown } | undefined)?.target ?? "").includes("email") ? "Another person already uses this email address" : "Username already exists");
      }
      throw error;
    }
  }

  async updateUser(companyId: string, actorUserId: string, actorRole: UserRole, targetUserId: string, input: UpdateUserRequestDto) {
    if (actorUserId === targetUserId && (input.status === "DISABLED" || input.role === "OPERATOR")) {
      throw new ForbiddenException("You cannot disable or demote your own administrator account");
    }
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findFirst({ where: { id: targetUserId, companyId }, include: userInclude });
      if (!current) throw new NotFoundException("User not found");
      assertRoleChangeAllowed(actorRole, current.role, input.role as UserRole | undefined);
      if (input.shiftIds !== undefined) await assertCompanyShifts(tx, companyId, input.shiftIds);
      const nextRole = (input.role ?? current.role) as UserRole;
      const nextStatus = input.status ?? current.status;
      const losesAdmin = ADMIN_ROLES.includes(current.role) && current.status === "ACTIVE" && (!ADMIN_ROLES.includes(nextRole) || nextStatus === "DISABLED");
      if (losesAdmin) {
        const activeAdmins = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "User" WHERE "companyId" = ${companyId}::uuid AND role IN ('OWNER', 'ADMIN') AND status = 'ACTIVE' FOR UPDATE
        `;
        if (activeAdmins.length <= 1) throw new BadRequestException("At least one active administrator is required");
      }
      const losesOwner = current.role === "OWNER" && current.status === "ACTIVE" && (nextRole !== "OWNER" || nextStatus === "DISABLED");
      if (losesOwner) {
        const owners = await tx.user.count({ where: { companyId, role: "OWNER", status: "ACTIVE" } });
        if (owners <= 1) throw new BadRequestException("The company needs at least one active owner");
      }
      const updated = await tx.user.update({
        where: { id: targetUserId },
        data: {
          ...(input.displayName !== undefined ? { displayName: input.displayName.trim() } : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.role !== undefined ? { role: input.role as UserRole } : {}),
          ...(input.status !== undefined ? { status: input.status as UserStatus } : {}),
          ...(input.shiftIds !== undefined ? {
            shiftAssignments: {
              deleteMany: {},
              create: [...new Set(input.shiftIds)].map((shiftDefinitionId) => ({ shiftDefinitionId })),
            },
          } : {}),
        },
        include: userInclude,
      });
      const before = publicUser(current);
      const after = publicUser(updated);
      await tx.auditEvent.create({ data: { actorUserId, action: "USER_UPDATED", entityType: "User", entityId: updated.id, before, after } });
      return after;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch((error: unknown) => { throw emailConflict(error); });
  }

  async updateProfile(userId: string, displayName: string, email?: string | null) {
    const updated = await this.prisma.user.update({
      where: { id: userId }, data: { displayName: displayName.trim(), ...(email !== undefined ? { email } : {}) }, include: userInclude,
    }).catch((error: unknown) => { throw emailConflict(error); });
    await this.prisma.auditEvent.create({
      data: { actorUserId: userId, action: "PROFILE_UPDATED", entityType: "User", entityId: userId, after: publicUser(updated) },
    });
    return publicUser(updated);
  }

  async resetPassword(companyId: string, actorUserId: string, targetUserId: string) {
    const password = await this.oneTimePassword(companyId);
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirst({ where: { id: targetUserId, companyId } });
      if (!user) throw new NotFoundException("User not found");
      await tx.user.update({ where: { id: targetUserId }, data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null } });
      await tx.session.updateMany({ where: { userId: targetUserId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditEvent.create({
        data: { actorUserId, action: "USER_PASSWORD_RESET", entityType: "User", entityId: targetUserId, after: { mustChangePassword: true } },
      });
    });
    return { temporaryPassword: password };
  }

  /** Lets a locked person sign in again with their current password. */
  async unlock(companyId: string, actorUserId: string, targetUserId: string) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirst({ where: { id: targetUserId, companyId } });
      if (!user) throw new NotFoundException("User not found");
      const updated = await tx.user.update({ where: { id: targetUserId }, data: { failedLoginCount: 0, lockedUntil: null }, include: userInclude });
      await tx.auditEvent.create({ data: { companyId, actorUserId, action: "USER_UNLOCKED", entityType: "User", entityId: targetUserId, before: { lockedUntil: user.lockedUntil?.toISOString() ?? null } } });
      return publicUser(updated);
    });
  }

  async deleteUser(companyId: string, actorUserId: string, actorRole: UserRole, targetUserId: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findFirst({
        where: { id: targetUserId, companyId },
        include: {
          shiftAssignments: true,
          memberships: { include: { team: { select: { id: true, name: true } } } },
          _count: { select: { instanceAssignments: true, entries: true, revisions: true, tagPosts: true, attachments: true, completedFollows: true, auditEvents: true, settingsUpdated: true } },
        },
      });
      if (!current) throw new NotFoundException("User not found");
      if (current.role === "OWNER" && actorRole !== "OWNER") throw new ForbiddenException("Only a company owner can remove an owner");
      if (ADMIN_ROLES.includes(current.role) && current.status === "ACTIVE") {
        const activeAdmins = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "User" WHERE "companyId" = ${companyId}::uuid AND role IN ('OWNER', 'ADMIN') AND status = 'ACTIVE' FOR UPDATE
        `;
        if (activeAdmins.length <= 1) throw new BadRequestException("At least one active administrator is required");
      }
      if (current.role === "OWNER" && current.status === "ACTIVE" && await tx.user.count({ where: { companyId, role: "OWNER", status: "ACTIVE" } }) <= 1) {
        throw new BadRequestException("The company needs at least one active owner");
      }
      if (actorUserId === targetUserId) throw new ForbiddenException("You cannot delete your own administrator account");
      const before = publicUser(current);
      const referenceCount = Object.values(current._count).reduce((sum, count) => sum + count, 0);
      if (referenceCount === 0) {
        await tx.user.delete({ where: { id: targetUserId } });
        await tx.auditEvent.create({ data: { actorUserId, action: "USER_DELETED", entityType: "User", entityId: targetUserId, before } });
        return { outcome: "DELETED" as const, id: targetUserId };
      }
      await tx.shiftAssignment.deleteMany({ where: { userId: targetUserId } });
      await tx.teamMembership.deleteMany({ where: { userId: targetUserId } });
      await tx.session.updateMany({ where: { userId: targetUserId, revokedAt: null }, data: { revokedAt: new Date() } });
      const updated = await tx.user.update({ where: { id: targetUserId }, data: { status: "DISABLED" }, include: userInclude });
      const after = publicUser(updated);
      await tx.auditEvent.create({ data: { actorUserId, action: "USER_DEACTIVATED", entityType: "User", entityId: targetUserId, before, after } });
      return { outcome: "DEACTIVATED" as const, user: after };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
