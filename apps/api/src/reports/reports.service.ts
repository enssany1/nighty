import { BadRequestException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service";
import type { AuthenticatedSession } from "../auth/auth.types";

export type ReportScope = "team" | "company";
const DAY = 86_400_000;
export const MAX_REPORT_DAYS = 92;

export interface OpenFollowRow {
  id: string; team: string; text: string; raisedBy: string; raisedOn: string; raisedShift: string; raisedAt: string;
  daysOpen: number; handovers: number; nowIn: string;
}
export interface ShiftRow {
  team: string; date: string; shift: string; hours: string; status: string; openedAt: string; handedOverAt: string; people: string;
  updates: number; todosDone: number; todosTotal: number; followsRaised: number; followsCompleted: number; followsCarriedOver: number;
}
export interface EntryRow { team: string; date: string; shift: string; time: string; author: string; type: string; status: string; text: string; }

const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const isoDate = (value: Date) => value.toISOString().slice(0, 10);
const TYPE_LABEL: Record<string, string> = { UPDATE: "Update", TODO: "To-do list", FOLLOW: "Follow" };

/** Date and time in the team's own time zone, so a report reads like the canvas did. */
function localTime(value: Date | null, timezone: string) {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(value);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
}

function parseDay(value: string | undefined, name: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException(`${name} must be a date such as 2026-11-01`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || isoDate(date) !== value) throw new BadRequestException(`${name} is not a real date`);
  return date;
}

@Injectable()
export class ReportsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** The teams a report covers: the active team, or every team of the company for company administrators. */
  async scope(auth: AuthenticatedSession, scope: ReportScope = "team") {
    if (scope === "company") {
      if (!auth.companyAdmin) throw new ForbiddenException("Only company administrators can report on every team");
      const teams = await this.prisma.team.findMany({ where: { companyId: auth.user.companyId }, select: { id: true, name: true }, orderBy: { name: "asc" } });
      return { label: `All teams in ${auth.company.name}`, teams };
    }
    if (!auth.team) throw new BadRequestException("Open a team first");
    return { label: auth.team.name, teams: [{ id: auth.team.id, name: auth.team.name }] };
  }

  async openFollows(auth: AuthenticatedSession, scope: ReportScope, now = new Date()) {
    const { label, teams } = await this.scope(auth, scope);
    const entries = await this.prisma.entry.findMany({
      where: { type: "FOLLOW", followStatus: "OPEN", shiftInstance: { operationalDay: { teamId: { in: teams.map((team) => team.id) } } } },
      orderBy: { createdAt: "asc" },
      include: {
        author: { select: { displayName: true } },
        shiftInstance: { include: { operationalDay: { include: { team: { select: { name: true, timezone: true } } } } } },
        followTransfers: { orderBy: { createdAt: "desc" }, include: { toShiftInstance: { include: { operationalDay: { select: { operationalDate: true } } } } } },
      },
    });
    const rows: OpenFollowRow[] = entries.map((entry) => {
      const day = entry.shiftInstance.operationalDay;
      const latest = entry.followTransfers[0]?.toShiftInstance;
      return {
        id: entry.id, team: day.team.name, text: entry.plainText.trim().slice(0, 2000),
        raisedBy: entry.author.displayName, raisedOn: isoDate(day.operationalDate), raisedShift: entry.shiftInstance.nameSnapshot,
        raisedAt: localTime(entry.createdAt, day.team.timezone),
        daysOpen: Math.max(0, Math.floor((now.getTime() - entry.createdAt.getTime()) / DAY)),
        handovers: entry.followTransfers.length,
        nowIn: latest ? `${latest.nameSnapshot}, ${isoDate(latest.operationalDay.operationalDate)}` : `${entry.shiftInstance.nameSnapshot}, ${isoDate(day.operationalDate)}`,
      };
    });
    return { title: "Open Follows", scope: label, generatedAt: now.toISOString(), rows };
  }

  async handovers(auth: AuthenticatedSession, scope: ReportScope, fromValue: string | undefined, toValue: string | undefined, now = new Date()) {
    const from = parseDay(fromValue, "from");
    const to = parseDay(toValue, "to");
    if (to < from) throw new BadRequestException("The end date is before the start date");
    if ((to.getTime() - from.getTime()) / DAY + 1 > MAX_REPORT_DAYS) throw new BadRequestException(`A report covers at most ${MAX_REPORT_DAYS} days`);
    const { label, teams } = await this.scope(auth, scope);
    const days = await this.prisma.operationalDay.findMany({
      where: { teamId: { in: teams.map((team) => team.id) }, operationalDate: { gte: from, lte: to } },
      orderBy: [{ operationalDate: "asc" }],
      include: {
        team: { select: { name: true, timezone: true } },
        shiftInstances: {
          orderBy: { positionSnapshot: "asc" },
          include: {
            assignmentSnapshots: { include: { user: { select: { displayName: true } } } },
            entries: { orderBy: { createdAt: "asc" }, include: { author: { select: { displayName: true } }, todoItems: { select: { completed: true } } } },
            incomingTransfers: { select: { status: true } },
            outgoingTransfers: { select: { id: true } },
          },
        },
      },
    });
    const shifts: ShiftRow[] = [];
    const entries: EntryRow[] = [];
    for (const day of days.sort((left, right) => left.operationalDate.getTime() - right.operationalDate.getTime() || left.team.name.localeCompare(right.team.name))) {
      for (const shift of day.shiftInstances) {
        const todos = shift.entries.flatMap((entry) => entry.todoItems);
        shifts.push({
          team: day.team.name, date: isoDate(day.operationalDate), shift: shift.nameSnapshot,
          hours: `${clock(shift.startMinuteSnapshot)}–${clock(shift.endMinuteSnapshot)}`,
          status: shift.status === "CLOSED" ? "Handed over" : shift.status === "ACTIVE" ? "Active" : "Upcoming",
          openedAt: localTime(shift.openedAt, day.team.timezone), handedOverAt: localTime(shift.closedAt, day.team.timezone),
          people: shift.assignmentSnapshots.map((assignment) => assignment.user.displayName).sort().join(", "),
          updates: shift.entries.filter((entry) => entry.type === "UPDATE").length,
          todosDone: todos.filter((item) => item.completed).length, todosTotal: todos.length,
          followsRaised: shift.entries.filter((entry) => entry.type === "FOLLOW").length,
          followsCompleted: shift.incomingTransfers.filter((transfer) => transfer.status === "COMPLETED").length,
          followsCarriedOver: shift.outgoingTransfers.length,
        });
        for (const entry of shift.entries) {
          entries.push({
            team: day.team.name, date: isoDate(day.operationalDate), shift: shift.nameSnapshot, time: localTime(entry.createdAt, day.team.timezone),
            author: entry.author.displayName, type: TYPE_LABEL[entry.type] ?? entry.type,
            status: entry.type === "FOLLOW" ? (entry.followStatus === "COMPLETED" ? "Completed" : "Open") : entry.type === "TODO" ? `${entry.todoItems.filter((item) => item.completed).length}/${entry.todoItems.length} done` : "",
            text: entry.plainText.trim().slice(0, 4000),
          });
        }
      }
    }
    return { title: "Handover activity", scope: label, from: isoDate(from), to: isoDate(to), generatedAt: now.toISOString(), shifts, entries };
  }
}
