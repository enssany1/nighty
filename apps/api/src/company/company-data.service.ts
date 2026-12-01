import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import archiver from "archiver";
import { existsSync } from "node:fs";
import type { Writable } from "node:stream";
import { PrismaService } from "../database/prisma.service";
import { AuditService, type AuditMetadata } from "../audit/audit.service";
import { attachmentPath } from "../common/storage/local-storage";


const json = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => (typeof item === "bigint" ? Number(item) : item), 2);
const safeName = (name: string) => name.replace(/[^\p{L}\p{N}._ -]+/gu, "_").slice(0, 120) || "file";

@Injectable()
export class CompanyDataService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Writes every record of the company, and its files, to a ZIP archive. Secrets and password hashes are left out. */
  async exportTo(companyId: string, actorUserId: string, output: Writable, metadata: AuditMetadata): Promise<void> {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, include: { branding: true, sso: true } });
    if (!company) throw new NotFoundException("Company not found");
    const teams = await this.prisma.team.findMany({ where: { companyId }, include: { notificationSettings: true }, orderBy: { name: "asc" } });
    const teamIds = teams.map((team) => team.id);
    const users = await this.prisma.user.findMany({
      where: { companyId }, orderBy: { username: "asc" },
      select: { id: true, username: true, displayName: true, email: true, role: true, status: true, createdAt: true, updatedAt: true, memberships: { select: { teamId: true, role: true, createdAt: true } }, shiftAssignments: { select: { shiftDefinitionId: true } } },
    });
    const userIds = users.map((user) => user.id);
    const [shiftDefinitions, operationalDays, tags, entries, tagPosts, attachments, auditEvents, settings] = await Promise.all([
      this.prisma.shiftDefinition.findMany({ where: { teamId: { in: teamIds } }, orderBy: [{ teamId: "asc" }, { position: "asc" }] }),
      this.prisma.operationalDay.findMany({ where: { teamId: { in: teamIds } }, include: { shiftInstances: { include: { assignmentSnapshots: true } } }, orderBy: [{ teamId: "asc" }, { operationalDate: "asc" }] }),
      this.prisma.tag.findMany({ where: { teamId: { in: teamIds } }, orderBy: [{ teamId: "asc" }, { position: "asc" }] }),
      this.prisma.entry.findMany({
        where: { shiftInstance: { operationalDay: { teamId: { in: teamIds } } } },
        include: { todoItems: true, revisions: true, tags: true, followTransfers: true }, orderBy: { createdAt: "asc" },
      }),
      this.prisma.tagPost.findMany({ where: { tag: { teamId: { in: teamIds } } }, orderBy: { createdAt: "asc" } }),
      this.prisma.attachment.findMany({ where: { uploadedById: { in: userIds } }, orderBy: { createdAt: "asc" } }),
      this.prisma.auditEvent.findMany({ where: { OR: [{ companyId }, { actorUserId: { in: userIds } }] }, orderBy: { createdAt: "asc" } }),
      this.prisma.appSetting.findMany({ where: { key: { startsWith: `company:${companyId}:` } } }),
    ]);

    const archive = archiver("zip", { zlib: { level: 6 } });
    const finished = new Promise<void>((resolve, reject) => {
      archive.on("error", reject);
      output.on("error", reject);
      output.on("close", () => resolve());
      output.on("finish", () => resolve());
    });
    archive.pipe(output);
    const files = attachments.map((attachment) => ({ ...attachment, file: `attachments/${attachment.id}-${safeName(attachment.originalName)}` }));
    archive.append([
      `Nighty data export for ${company.name}`,
      `Created ${new Date().toISOString()}`,
      "",
      "Each .json file holds one kind of record. Attachments are in the attachments folder;",
      "attachments.json links each file to its entry or Tag post.",
      "Password hashes, sessions, single sign-on secrets and Teams webhook addresses are not included.",
      "",
    ].join("\n"), { name: "README.txt" });
    archive.append(json({
      id: company.id, name: company.name, status: company.status, createdAt: company.createdAt,
      branding: company.branding ? { accentColor: company.branding.accentColor, logo: company.branding.logo ? "branding/logo" : null } : null,
      singleSignOn: company.sso ? { provider: company.sso.provider, issuer: company.sso.issuer, clientId: company.sso.clientId, emailDomains: company.sso.emailDomains, enabled: company.sso.enabled, ssoOnly: company.sso.ssoOnly, autoCreateUsers: company.sso.autoCreateUsers } : null,
    }), { name: "company.json" });
    if (company.branding?.logo) archive.append(Buffer.from(company.branding.logo), { name: `branding/logo.${company.branding.logoMimeType?.split("/")[1] ?? "png"}` });
    archive.append(json(teams.map(({ notificationSettings, ...team }) => ({ ...team, notifications: notificationSettings ? { teamsOnHandover: notificationSettings.teamsOnHandover, emailIncomingShift: notificationSettings.emailIncomingShift, emailLeads: notificationSettings.emailLeads, digestEnabled: notificationSettings.digestEnabled } : null }))), { name: "teams.json" });
    archive.append(json(users), { name: "users.json" });
    archive.append(json(shiftDefinitions), { name: "shifts.json" });
    archive.append(json(operationalDays), { name: "operational-days.json" });
    archive.append(json(tags), { name: "tags.json" });
    archive.append(json(entries), { name: "entries.json" });
    archive.append(json(tagPosts), { name: "tag-posts.json" });
    archive.append(json(files.map(({ storageKey: _key, ...file }) => file)), { name: "attachments.json" });
    archive.append(json(auditEvents), { name: "audit.json" });
    archive.append(json(settings.map((row) => ({ key: row.key.slice(`company:${companyId}:`.length), value: row.value }))), { name: "settings.json" });
    for (const file of files) {
      const path = attachmentPath(file.storageKey);
      if (existsSync(path)) archive.file(path, { name: file.file });
    }
    await this.audit.write(this.prisma, {
      companyId, actorUserId, action: "COMPANY_EXPORTED", entityType: "Company", entityId: companyId,
      after: { teams: teams.length, users: users.length, entries: entries.length, attachments: attachments.length }, metadata,
    });
    await archive.finalize();
    await finished;
  }
}
