import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { PrismaService } from "../database/prisma.service";
import { AuditService } from "../audit/audit.service";
import type { AuthenticatedSession } from "../auth/auth.types";
import { openSecret, sealSecret } from "../common/secrets/secret-box";
import { renderDigest, renderHandover, renderTest, type Rendered } from "./messages";
import { MAIL_SENDER, TEAMS_SENDER, teamsWebhookProblem, webhookHint, type MailSender, type TeamsSender } from "./senders";

const DAY = 86_400_000;
/** Minutes to wait before each retry; after the last one a message is marked failed. */
const RETRY_MINUTES = [1, 5, 30, 120];
const LEASE_MINUTES = 5;

export interface NotificationSettingsInput {
  teamsOnHandover?: boolean; emailIncomingShift?: boolean; emailLeads?: boolean;
  digestEnabled?: boolean; digestHour?: number; digestMinDays?: number;
}

function localParts(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "00";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, hour: Number(part("hour")), time: `${part("hour")}:${part("minute")}` };
}

function link(path = "") {
  const base = process.env.PUBLIC_URL?.trim().replace(/\/$/, "");
  return base ? `${base}${path}` : null;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(TEAMS_SENDER) private readonly teams: TeamsSender,
  ) {}

  /** Company administrators manage every team; a lead manages their own. */
  private async assertCanManage(auth: AuthenticatedSession, teamId: string) {
    const team = await this.prisma.team.findFirst({ where: { id: teamId, companyId: auth.user.companyId }, select: { id: true, name: true } });
    if (!team) throw new NotFoundException("Team not found");
    if (auth.companyAdmin) return team;
    const membership = await this.prisma.teamMembership.findUnique({ where: { teamId_userId: { teamId, userId: auth.user.id } } });
    if (membership?.role !== "LEAD") throw new ForbiddenException("Only the team's leads and company administrators can change its notifications");
    return team;
  }

  async settings(auth: AuthenticatedSession, teamId: string) {
    await this.assertCanManage(auth, teamId);
    const settings = await this.prisma.teamNotificationSettings.findUnique({ where: { teamId } });
    const people = await this.prisma.teamMembership.findMany({ where: { teamId, user: { status: "ACTIVE" } }, select: { user: { select: { email: true } } } });
    return {
      emailConfigured: this.mail.configured,
      teamsWebhook: settings?.teamsWebhookHint ?? null,
      teamsOnHandover: settings?.teamsOnHandover ?? true,
      emailIncomingShift: settings?.emailIncomingShift ?? false,
      emailLeads: settings?.emailLeads ?? false,
      digestEnabled: settings?.digestEnabled ?? false,
      digestHour: settings?.digestHour ?? 7,
      digestMinDays: settings?.digestMinDays ?? 2,
      membersWithoutEmail: people.filter((person) => !person.user.email).length,
    };
  }

  async update(auth: AuthenticatedSession, teamId: string, input: NotificationSettingsInput) {
    await this.assertCanManage(auth, teamId);
    const data = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
    await this.prisma.$transaction(async (tx) => {
      await tx.teamNotificationSettings.upsert({ where: { teamId }, create: { teamId, ...data }, update: data });
      await this.audit.write(tx, { companyId: auth.user.companyId, actorUserId: auth.user.id, action: "NOTIFICATIONS_UPDATED", entityType: "Team", entityId: teamId, after: data as Prisma.InputJsonValue });
    });
    return this.settings(auth, teamId);
  }

  async setTeamsWebhook(auth: AuthenticatedSession, teamId: string, url: string | null) {
    await this.assertCanManage(auth, teamId);
    if (url !== null) {
      const problem = teamsWebhookProblem(url);
      if (problem) throw new BadRequestException(problem);
    }
    const data = url === null ? { teamsWebhookSecret: null, teamsWebhookHint: null } : { teamsWebhookSecret: sealSecret(url.trim()), teamsWebhookHint: webhookHint(url) };
    await this.prisma.$transaction(async (tx) => {
      await tx.teamNotificationSettings.upsert({ where: { teamId }, create: { teamId, ...data }, update: data });
      // The address itself is a secret, so the audit trail records only that it changed.
      await this.audit.write(tx, { companyId: auth.user.companyId, actorUserId: auth.user.id, action: url === null ? "TEAMS_WEBHOOK_REMOVED" : "TEAMS_WEBHOOK_SET", entityType: "Team", entityId: teamId, ...(url === null ? {} : { after: { hint: data.teamsWebhookHint } }) });
    });
    return this.settings(auth, teamId);
  }

  /** Queues a test message to the team's channel and to the person asking, then delivers it straight away. */
  async sendTest(auth: AuthenticatedSession, teamId: string) {
    const team = await this.assertCanManage(auth, teamId);
    const settings = await this.prisma.teamNotificationSettings.findUnique({ where: { teamId } });
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.user.id }, select: { email: true } });
    const rendered = renderTest(team.name, auth.company.name, auth.user.displayName);
    const targets: Array<{ channel: "EMAIL" | "TEAMS"; recipient: string }> = [];
    if (settings?.teamsWebhookSecret) targets.push({ channel: "TEAMS", recipient: "teams" });
    if (this.mail.configured && me.email) targets.push({ channel: "EMAIL", recipient: me.email });
    if (!targets.length) throw new BadRequestException("Nothing to test yet: add a Microsoft Teams webhook, or an email address to your profile on a server with email set up.");
    const ids = await this.enqueue(this.prisma, auth.user.companyId, teamId, "TEST", rendered, targets);
    await this.deliver(ids);
    return this.log(auth, teamId);
  }

  async log(auth: AuthenticatedSession, teamId: string) {
    await this.assertCanManage(auth, teamId);
    return this.prisma.notification.findMany({
      where: { teamId }, orderBy: { createdAt: "desc" }, take: 50,
      select: { id: true, event: true, channel: true, recipient: true, subject: true, status: true, attempts: true, lastError: true, createdAt: true, sentAt: true },
    });
  }

  private async enqueue(client: Pick<Prisma.TransactionClient, "notification">, companyId: string, teamId: string, event: string, rendered: Rendered, targets: Array<{ channel: "EMAIL" | "TEAMS"; recipient: string }>) {
    const ids: string[] = [];
    for (const target of targets) {
      const payload = target.channel === "TEAMS" ? { card: rendered.card } : { text: rendered.text, html: rendered.html };
      const created = await client.notification.create({ data: { companyId, teamId, event, channel: target.channel, recipient: target.recipient, subject: rendered.subject.slice(0, 300), payload: payload as Prisma.InputJsonValue } });
      ids.push(created.id);
    }
    return ids;
  }

  /** Called after a Handover commits. A failure here is logged and never undoes the Handover. */
  async handoverCompleted(teamId: string, closedShiftId: string, openedShiftId: string, actorUserId: string, now = new Date()) {
    try {
      const settings = await this.prisma.teamNotificationSettings.findUnique({ where: { teamId } });
      if (!settings) return [];
      const wantsTeams = !!settings.teamsWebhookSecret && settings.teamsOnHandover;
      const wantsEmail = this.mail.configured && (settings.emailIncomingShift || settings.emailLeads);
      if (!wantsTeams && !wantsEmail) return [];
      const [closed, opened, actor] = await Promise.all([
        this.prisma.shiftInstance.findUniqueOrThrow({ where: { id: closedShiftId }, include: { operationalDay: { include: { team: { include: { company: { select: { name: true } } } } } }, entries: { include: { todoItems: { select: { completed: true } } } } } }),
        this.prisma.shiftInstance.findUniqueOrThrow({ where: { id: openedShiftId }, include: { assignmentSnapshots: { include: { user: { select: { displayName: true, email: true, status: true } } } }, incomingTransfers: { where: { status: "OPEN", fromShiftInstanceId: closedShiftId }, include: { sourceEntry: { include: { author: { select: { displayName: true } } } } } } } }),
        this.prisma.user.findUniqueOrThrow({ where: { id: actorUserId }, select: { displayName: true } }),
      ]);
      const team = closed.operationalDay.team;
      const todos = closed.entries.flatMap((entry) => entry.todoItems);
      const rendered = renderHandover({
        teamName: team.name, companyName: team.company.name, date: closed.operationalDay.operationalDate.toISOString().slice(0, 10),
        fromShift: closed.nameSnapshot, toShift: opened.nameSnapshot, handedOverBy: actor.displayName, handedOverAt: localParts(now, team.timezone).time,
        updates: closed.entries.filter((entry) => entry.type === "UPDATE").length, todosDone: todos.filter((item) => item.completed).length, todosTotal: todos.length,
        incomingPeople: opened.assignmentSnapshots.map((assignment) => assignment.user.displayName).sort(),
        follows: opened.incomingTransfers.map((transfer) => ({ text: transfer.sourceEntry.plainText, raisedBy: transfer.sourceEntry.author.displayName, daysOpen: Math.floor((now.getTime() - transfer.sourceEntry.createdAt.getTime()) / DAY) })),
        link: link(),
      });
      const targets: Array<{ channel: "EMAIL" | "TEAMS"; recipient: string }> = [];
      if (wantsTeams) targets.push({ channel: "TEAMS", recipient: "teams" });
      if (wantsEmail) {
        const emails = new Set<string>();
        if (settings.emailIncomingShift) for (const assignment of opened.assignmentSnapshots) if (assignment.user.email && assignment.user.status === "ACTIVE") emails.add(assignment.user.email);
        if (settings.emailLeads) {
          const leads = await this.prisma.teamMembership.findMany({ where: { teamId, role: "LEAD", user: { status: "ACTIVE", email: { not: null } } }, select: { user: { select: { email: true } } } });
          for (const lead of leads) emails.add(lead.user.email!);
        }
        for (const email of [...emails].sort()) targets.push({ channel: "EMAIL", recipient: email });
      }
      return await this.enqueue(this.prisma, team.companyId, teamId, "HANDOVER", rendered, targets);
    } catch (error) {
      this.logger.error(`Handover notification for team ${teamId} could not be queued: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }

  /** Queues each team's daily reminder of old open Follows at the team's chosen local hour. */
  async queueDigests(now = new Date()) {
    const teams = await this.prisma.teamNotificationSettings.findMany({ where: { digestEnabled: true, team: { company: { status: "ACTIVE" } } }, include: { team: { include: { company: { select: { name: true } } } } } });
    const queued: string[] = [];
    for (const settings of teams) {
      const local = localParts(now, settings.team.timezone);
      if (local.hour !== settings.digestHour || settings.digestLastSentOn?.toISOString().slice(0, 10) === local.date) continue;
      await this.prisma.teamNotificationSettings.update({ where: { teamId: settings.teamId }, data: { digestLastSentOn: new Date(`${local.date}T00:00:00.000Z`) } });
      const cutoff = new Date(now.getTime() - settings.digestMinDays * DAY);
      const follows = await this.prisma.entry.findMany({
        where: { type: "FOLLOW", followStatus: "OPEN", createdAt: { lte: cutoff }, shiftInstance: { operationalDay: { teamId: settings.teamId } } },
        orderBy: { createdAt: "asc" }, take: 50,
        include: { author: { select: { displayName: true } }, followTransfers: { orderBy: { createdAt: "desc" }, take: 1, include: { toShiftInstance: { select: { nameSnapshot: true } } } }, shiftInstance: { select: { nameSnapshot: true } } },
      });
      if (!follows.length) continue;
      const rendered = renderDigest({ teamName: settings.team.name, companyName: settings.team.company.name, minDays: settings.digestMinDays, link: link(),
        follows: follows.map((follow) => ({ text: follow.plainText, raisedBy: follow.author.displayName, daysOpen: Math.floor((now.getTime() - follow.createdAt.getTime()) / DAY), nowIn: follow.followTransfers[0]?.toShiftInstance.nameSnapshot ?? follow.shiftInstance.nameSnapshot })) });
      const targets: Array<{ channel: "EMAIL" | "TEAMS"; recipient: string }> = [];
      if (settings.teamsWebhookSecret) targets.push({ channel: "TEAMS", recipient: "teams" });
      if (this.mail.configured) {
        const leads = await this.prisma.teamMembership.findMany({ where: { teamId: settings.teamId, role: "LEAD", user: { status: "ACTIVE", email: { not: null } } }, select: { user: { select: { email: true } } } });
        for (const lead of leads) targets.push({ channel: "EMAIL", recipient: lead.user.email! });
      }
      queued.push(...await this.enqueue(this.prisma, settings.team.companyId, settings.teamId, "FOLLOW_DIGEST", rendered, targets));
    }
    return queued;
  }

  /** Sends messages that are due. Each is leased first, so two workers never send the same one. */
  async deliverDue(now = new Date(), limit = 20) {
    const due = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "Notification" SET "nextAttemptAt" = ${new Date(now.getTime() + LEASE_MINUTES * 60_000)}
      WHERE id IN (SELECT id FROM "Notification" WHERE status = 'PENDING' AND "nextAttemptAt" <= ${now} ORDER BY "nextAttemptAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED)
      RETURNING id`;
    return this.deliver(due.map((row) => row.id), now);
  }

  private async deliver(ids: string[], now = new Date()) {
    let sent = 0;
    for (const id of ids) {
      const notification = await this.prisma.notification.findUnique({ where: { id }, include: { team: { select: { notificationSettings: { select: { teamsWebhookSecret: true } } } } } });
      if (!notification || notification.status !== "PENDING") continue;
      try {
        const payload = notification.payload as { text?: string; html?: string; card?: unknown };
        if (notification.channel === "TEAMS") {
          const secret = notification.team?.notificationSettings?.teamsWebhookSecret;
          if (!secret) throw new Error("The team no longer has a Microsoft Teams webhook");
          await this.teams.post(openSecret(secret), payload.card);
        } else {
          await this.mail.send({ to: notification.recipient, subject: notification.subject, text: payload.text ?? "", html: payload.html ?? "" });
        }
        await this.prisma.notification.update({ where: { id }, data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 }, lastError: null } });
        sent += 1;
      } catch (error) {
        const attempts = notification.attempts + 1;
        const wait = RETRY_MINUTES[attempts - 1];
        await this.prisma.notification.update({ where: { id }, data: {
          attempts, lastError: (error instanceof Error ? error.message : String(error)).slice(0, 500),
          ...(wait === undefined ? { status: "FAILED" as const } : { nextAttemptAt: new Date(now.getTime() + wait * 60_000) }),
        } });
      }
    }
    return sent;
  }
}
