import { NotificationsService } from "../notifications/notifications.service";
import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { Prisma, type FollowStatus, type UserRole } from "../generated/prisma/client";
import { PrismaService } from "../database/prisma.service";
import { isRetryableSerializationError, transitionShift } from "./shift-transition";

export function nextOperationalDate(date: Date): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

const shiftWithAccess = { assignmentSnapshots: true, operationalDay: true } as const;

@Injectable()
export class HandoverService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(NotificationsService) private readonly notifications?: NotificationsService,
  ) {}

  async handover(teamId: string, shiftInstanceId: string, userId: string, role: UserRole) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const result = await this.prisma.$transaction(
          (tx) => this.handoverTransaction(tx, teamId, shiftInstanceId, userId, role),
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        // Messages are queued once the Handover is committed; queuing never undoes it.
        if (!result.alreadyCompleted) await this.notifications?.handoverCompleted(teamId, result.closedShiftId, result.openedShiftId, userId);
        return result;
      } catch (error) {
        if (isRetryableSerializationError(error) && attempt < 2) continue;
        throw error;
      }
    }
    throw new ConflictException("Handover could not be serialized");
  }

  private async handoverTransaction(tx: Prisma.TransactionClient, teamId: string, shiftInstanceId: string, userId: string, role: UserRole) {
    const owned = await tx.shiftInstance.findFirst({ where: { id: shiftInstanceId, operationalDay: { teamId } }, select: { id: true } });
    if (!owned) throw new NotFoundException("Shift instance not found");
    await tx.$queryRaw`SELECT id FROM "ShiftInstance" WHERE id = ${shiftInstanceId}::uuid FOR UPDATE`;
    const current = await tx.shiftInstance.findUnique({ where: { id: shiftInstanceId }, include: shiftWithAccess });
    if (!current) throw new NotFoundException("Shift instance not found");
    if (role !== "ADMIN" && !current.assignmentSnapshots.some((assignment) => assignment.userId === userId)) {
      throw new ForbiddenException("You are not assigned to this shift");
    }
    const next = await this.resolveSuccessor(tx, current);
    await tx.$queryRaw`SELECT id FROM "ShiftInstance" WHERE id = ${next.id}::uuid FOR UPDATE`;

    if (current.status === "CLOSED") {
      const transferredFollowCount = await tx.followTransfer.count({ where: { fromShiftInstanceId: current.id, toShiftInstanceId: next.id } });
      return { closedShiftId: current.id, openedShiftId: next.id, transferredFollowCount, alreadyCompleted: true };
    }
    if (current.status !== "ACTIVE") throw new ConflictException("Only the active shift can be handed over");
    if (next.status !== "UPCOMING") throw new ConflictException("The next shift is not available");

    const transferredFollowCount = await transitionShift(tx, current.id, next.id, new Date());
    await tx.auditEvent.create({
      data: {
        actorUserId: userId, action: "SHIFT_HANDOVER", entityType: "ShiftInstance", entityId: current.id,
        before: { status: "ACTIVE" }, after: { status: "CLOSED", openedShiftId: next.id, transferredFollowCount },
      },
    });
    return { closedShiftId: current.id, openedShiftId: next.id, transferredFollowCount, alreadyCompleted: false };
  }

  private async resolveSuccessor(tx: Prisma.TransactionClient, current: { id: string; operationalDayId: string; positionSnapshot: number; operationalDay: { teamId: string; operationalDate: Date } }) {
    const teamId = current.operationalDay.teamId;
    const sameDay = await tx.shiftInstance.findFirst({
      where: { operationalDayId: current.operationalDayId, positionSnapshot: { gt: current.positionSnapshot } },
      orderBy: { positionSnapshot: "asc" },
    });
    if (sameDay) return sameDay;
    const operationalDate = nextOperationalDate(current.operationalDay.operationalDate);
    let day = await tx.operationalDay.findUnique({
      where: { teamId_operationalDate: { teamId, operationalDate } }, include: { shiftInstances: { orderBy: { positionSnapshot: "asc" } } },
    });
    if (!day) {
      const definitions = await tx.shiftDefinition.findMany({
        where: { teamId, active: true }, orderBy: { position: "asc" }, include: { assignments: true },
      });
      if (!definitions.length) throw new ConflictException("No active shift schedule is available");
      day = await tx.operationalDay.create({
        data: {
          teamId, operationalDate, boundaryMinute: definitions[0]!.startMinute,
          shiftInstances: { create: definitions.map((definition) => ({
            definitionId: definition.id, nameSnapshot: definition.name,
            startMinuteSnapshot: definition.startMinute, endMinuteSnapshot: definition.endMinute,
            positionSnapshot: definition.position, status: "UPCOMING",
            assignmentSnapshots: { create: definition.assignments.map((assignment) => ({ userId: assignment.userId })) },
          })) },
        },
        include: { shiftInstances: { orderBy: { positionSnapshot: "asc" } } },
      });
    }
    const successor = day.shiftInstances[0];
    if (!successor) throw new ConflictException("The next operational day has no shifts");
    return successor;
  }

  async updateFollowStatus(teamId: string, transferId: string, userId: string, role: UserRole, status: FollowStatus) {
    return this.prisma.$transaction(async (tx) => {
      const transfer = await tx.followTransfer.findFirst({
        where: { id: transferId, toShiftInstance: { operationalDay: { teamId } } },
        include: { toShiftInstance: { include: { assignmentSnapshots: true } }, sourceEntry: true },
      });
      if (!transfer) throw new NotFoundException("Follow transfer not found");
      const assigned = transfer.toShiftInstance.assignmentSnapshots.some((assignment) => assignment.userId === userId);
      if (transfer.toShiftInstance.status !== "ACTIVE" || (role !== "ADMIN" && !assigned)) {
        throw new ForbiddenException("This Follow is read-only");
      }
      const completed = status === "COMPLETED";
      const updated = await tx.followTransfer.update({
        where: { id: transferId },
        data: { status, completedById: completed ? userId : null, completedAt: completed ? new Date() : null },
      });
      await tx.entry.update({ where: { id: transfer.sourceEntryId }, data: { followStatus: status } });
      await tx.auditEvent.create({ data: { actorUserId: userId, action: "FOLLOW_STATUS_UPDATED", entityType: "FollowTransfer", entityId: transferId, before: { status: transfer.status }, after: { status } } });
      return updated;
    });
  }
}
