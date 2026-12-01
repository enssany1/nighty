import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, type DayRolloverMode, type TeamRole } from "../generated/prisma/client";
import { PrismaService } from "../database/prisma.service";
import { DayRolloverService } from "../operations/day-rollover.service";
import type { AuthenticatedSession } from "../auth/auth.types";

export type TeamTemplate = "THREE_SHIFTS" | "TWO_SHIFTS" | "COPY_ACTIVE";

const TEMPLATES: Record<Exclude<TeamTemplate, "COPY_ACTIVE">, Array<{ name: string; startMinute: number; endMinute: number }>> = {
  THREE_SHIFTS: [
    { name: "Morning", startMinute: 420, endMinute: 900 },
    { name: "Evening", startMinute: 900, endMinute: 1380 },
    { name: "Night", startMinute: 1380, endMinute: 420 },
  ],
  TWO_SHIFTS: [
    { name: "Day", startMinute: 420, endMinute: 1140 },
    { name: "Night", startMinute: 1140, endMinute: 420 },
  ],
};

export function validTimezone(value: string): string {
  const zone = value.trim();
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone }).format(new Date());
  } catch {
    throw new BadRequestException("Unknown time zone");
  }
  return zone;
}

function duplicateName(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

@Injectable()
export class TeamsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DayRolloverService) private readonly rollover: DayRolloverService,
  ) {}

  /** A company administrator manages every team of the company; a lead manages their own team. */
  private async assertCanManage(auth: AuthenticatedSession, teamId: string) {
    const team = await this.prisma.team.findFirst({ where: { id: teamId, companyId: auth.user.companyId } });
    if (!team) throw new NotFoundException("Team not found");
    if (auth.companyAdmin) return team;
    const membership = await this.prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId, userId: auth.user.id } } });
    if (membership?.role !== "LEAD") throw new ForbiddenException("Only team leads and company administrators can manage this team");
    return team;
  }

  /** Teams the person can open, with what the Teams page shows for each. */
  async list(auth: AuthenticatedSession) {
    const teams = await this.prisma.team.findMany({
      where: { companyId: auth.user.companyId, ...(auth.companyAdmin ? {} : { memberships: { some: { userId: auth.user.id } } }) },
      orderBy: { name: "asc" },
      include: {
        memberships: { include: { user: { select: { id: true, displayName: true, status: true } } } },
        shiftDefinitions: { where: { active: true }, orderBy: { position: "asc" } },
      },
    });
    const activeShifts = await this.prisma.shiftInstance.findMany({
      where: { status: "ACTIVE", operationalDay: { teamId: { in: teams.map((team) => team.id) } } },
      select: { nameSnapshot: true, startMinuteSnapshot: true, endMinuteSnapshot: true, operationalDay: { select: { teamId: true } } },
    });
    const openFollows = await this.prisma.entry.groupBy({
      by: ["shiftInstanceId"], where: { type: "FOLLOW", followStatus: "OPEN", shiftInstance: { operationalDay: { teamId: { in: teams.map((team) => team.id) } } } },
      _count: { _all: true },
    });
    const shiftTeams = await this.prisma.shiftInstance.findMany({
      where: { id: { in: openFollows.map((row) => row.shiftInstanceId) } }, select: { id: true, operationalDay: { select: { teamId: true } } },
    });
    const teamOfShift = new Map(shiftTeams.map((shift) => [shift.id, shift.operationalDay.teamId]));
    const followsByTeam = new Map<string, number>();
    for (const row of openFollows) {
      const teamId = teamOfShift.get(row.shiftInstanceId);
      if (teamId) followsByTeam.set(teamId, (followsByTeam.get(teamId) ?? 0) + row._count._all);
    }
    return teams.map((team) => {
      const active = activeShifts.find((shift) => shift.operationalDay.teamId === team.id);
      const members = team.memberships.filter((membership) => membership.user.status === "ACTIVE");
      const mine = team.memberships.find((membership) => membership.userId === auth.user.id);
      return {
        id: team.id,
        name: team.name,
        timezone: team.timezone,
        dayRollover: team.dayRollover,
        memberCount: members.length,
        leads: members.filter((membership) => membership.role === "LEAD").map((membership) => membership.user.displayName).sort(),
        openFollows: followsByTeam.get(team.id) ?? 0,
        shifts: team.shiftDefinitions.map((shift) => ({ id: shift.id, name: shift.name, startMinute: shift.startMinute, endMinute: shift.endMinute })),
        activeShift: active ? { name: active.nameSnapshot, startMinute: active.startMinuteSnapshot, endMinute: active.endMinuteSnapshot } : null,
        myRole: mine?.role ?? null,
        canManage: auth.companyAdmin || mine?.role === "LEAD",
      };
    });
  }

  async create(auth: AuthenticatedSession, input: { name: string; timezone?: string; template?: TeamTemplate }) {
    const name = input.name.trim();
    if (!name) throw new BadRequestException("Team name is required");
    const template = input.template ?? "THREE_SHIFTS";
    let shifts = template === "COPY_ACTIVE" ? [] : TEMPLATES[template];
    if (template === "COPY_ACTIVE") {
      if (!auth.team) throw new BadRequestException("There is no team to copy shifts from");
      shifts = (await this.prisma.shiftDefinition.findMany({ where: { teamId: auth.team.id, active: true }, orderBy: { position: "asc" } }))
        .map((shift) => ({ name: shift.name, startMinute: shift.startMinute, endMinute: shift.endMinute }));
      if (!shifts.length) throw new BadRequestException("The current team has no shifts to copy");
    }
    const timezone = validTimezone(input.timezone ?? auth.team?.timezone ?? "Asia/Muscat");
    let team;
    try {
      team = await this.prisma.$transaction(async (tx) => {
        const created = await tx.team.create({
          data: {
            companyId: auth.user.companyId, name, timezone,
            memberships: { create: { userId: auth.user.id, role: "LEAD" } },
            shiftDefinitions: { create: shifts.map((shift, index) => ({
              ...shift, position: index + 1,
              assignments: { create: { userId: auth.user.id } },
            })) },
          },
        });
        await tx.auditEvent.create({ data: { actorUserId: auth.user.id, action: "TEAM_CREATED", entityType: "Team", entityId: created.id, after: { name, timezone, template } } });
        return created;
      });
    } catch (error) {
      if (duplicateName(error)) throw new ConflictException("A team with this name already exists");
      throw error;
    }
    // Open today's operational day for the new team straight away.
    await this.rollover.rollForward(team.id);
    return team;
  }

  async update(auth: AuthenticatedSession, teamId: string, input: { name?: string; timezone?: string; dayRollover?: DayRolloverMode }) {
    const current = await this.assertCanManage(auth, teamId);
    const data = {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.timezone !== undefined ? { timezone: validTimezone(input.timezone) } : {}),
      ...(input.dayRollover !== undefined ? { dayRollover: input.dayRollover } : {}),
    };
    if (data.name === "") throw new BadRequestException("Team name is required");
    try {
      const updated = await this.prisma.team.update({ where: { id: teamId }, data });
      await this.prisma.auditEvent.create({ data: {
        actorUserId: auth.user.id, action: "TEAM_UPDATED", entityType: "Team", entityId: teamId,
        before: { name: current.name, timezone: current.timezone, dayRollover: current.dayRollover },
        after: { name: updated.name, timezone: updated.timezone, dayRollover: updated.dayRollover },
      } });
      return updated;
    } catch (error) {
      if (duplicateName(error)) throw new ConflictException("A team with this name already exists");
      throw error;
    }
  }

  async members(auth: AuthenticatedSession, teamId: string) {
    const team = await this.prisma.team.findFirst({ where: { id: teamId, companyId: auth.user.companyId } });
    if (!team) throw new NotFoundException("Team not found");
    if (!auth.companyAdmin && !await this.prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId, userId: auth.user.id } } })) {
      throw new NotFoundException("Team not found");
    }
    const memberships = await this.prisma.teamMembership.findMany({
      where: { teamId },
      include: { user: { select: { id: true, username: true, displayName: true, role: true, status: true } } },
      orderBy: { user: { displayName: "asc" } },
    });
    return memberships.map((membership) => ({ ...membership.user, userId: membership.user.id, teamRole: membership.role }));
  }

  /** Active people in the company who are not in the team yet, for the "Add member" picker. */
  async candidates(auth: AuthenticatedSession, teamId: string) {
    await this.assertCanManage(auth, teamId);
    return this.prisma.user.findMany({
      where: { companyId: auth.user.companyId, status: "ACTIVE", memberships: { none: { teamId } } },
      select: { id: true, username: true, displayName: true },
      orderBy: { displayName: "asc" },
    });
  }

  async setMember(auth: AuthenticatedSession, teamId: string, userId: string, role: TeamRole) {
    await this.assertCanManage(auth, teamId);
    const user = await this.prisma.user.findFirst({ where: { id: userId, companyId: auth.user.companyId } });
    if (!user) throw new NotFoundException("User not found");
    const before = await this.prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId, userId } } });
    const membership = await this.prisma.teamMembership.upsert({
      where: { teamId_userId: { teamId, userId } }, create: { teamId, userId, role }, update: { role },
    });
    await this.prisma.auditEvent.create({ data: {
      actorUserId: auth.user.id, action: before ? "TEAM_MEMBER_UPDATED" : "TEAM_MEMBER_ADDED", entityType: "Team", entityId: teamId,
      ...(before ? { before: { userId, role: before.role } } : {}), after: { userId, role },
    } });
    return membership;
  }

  async removeMember(auth: AuthenticatedSession, teamId: string, userId: string) {
    await this.assertCanManage(auth, teamId);
    const membership = await this.prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId, userId } } });
    if (!membership) throw new NotFoundException("Not a member of this team");
    await this.prisma.$transaction([
      this.prisma.shiftAssignment.deleteMany({ where: { userId, shiftDefinition: { teamId } } }),
      this.prisma.teamMembership.delete({ where: { teamId_userId: { teamId, userId } } }),
      this.prisma.auditEvent.create({ data: { actorUserId: auth.user.id, action: "TEAM_MEMBER_REMOVED", entityType: "Team", entityId: teamId, before: { userId, role: membership.role } } }),
    ]);
  }
}
