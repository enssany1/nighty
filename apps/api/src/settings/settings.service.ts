import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { PrismaService } from "../database/prisma.service";
import { AuditService, type AuditMetadata } from "../audit/audit.service";
import type { GeneralSettingsRequestDto, RetentionSettingsRequestDto, SecuritySettingsRequestDto } from "../common/dto/contracts";

export const SETTING_DEFAULTS = {
  applicationName: "Nighty",
  subtitle: "Shift Operations Handover",
  timezone: "Asia/Muscat",
  dateFormat: "DD MMM YYYY",
  timeFormat: "24-hour" as "12-hour" | "24-hour",
  defaultLanding: "current-operational-day" as const,
  sessionIdleMinutes: 30 as const,
  passwordMinLength: 12,
  passwordRequireMix: false,
  passwordHistoryCount: 0,
  passwordMaxAgeDays: 0,
  lockoutAttempts: 5,
  lockoutMinutes: 15,
  retentionDays: 365,
  retentionAutomatic: false,
};

const KEY_BY_NAME = {
  applicationName: "productName",
  subtitle: "subtitle",
  timezone: "timezone",
  dateFormat: "dateFormat",
  timeFormat: "timeFormat",
  defaultLanding: "defaultLanding",
  sessionIdleMinutes: "sessionIdleMinutes",
  passwordMinLength: "passwordMinLength",
  passwordRequireMix: "passwordRequireMix",
  passwordHistoryCount: "passwordHistoryCount",
  passwordMaxAgeDays: "passwordMaxAgeDays",
  lockoutAttempts: "lockoutAttempts",
  lockoutMinutes: "lockoutMinutes",
  retentionDays: "retentionDays",
  retentionAutomatic: "retentionAutomatic",
} as const;

const integer = (value: unknown, valid: (n: number) => boolean, name: string) => {
  if (!Number.isInteger(value) || !valid(value as number)) throw new Error(`Invalid persisted ${name}`);
  return value as number;
};
const boolean = (value: unknown, name: string) => {
  if (typeof value !== "boolean") throw new Error(`Invalid persisted ${name}`);
  return value;
};

/** The password and sign-in rules of one company. */
export interface SecurityPolicy {
  passwordMinLength: number; passwordRequireMix: boolean; passwordHistoryCount: number;
  passwordMaxAgeDays: number; lockoutAttempts: number; lockoutMinutes: number;
}

export type SettingName = keyof typeof SETTING_DEFAULTS;

export function parseSetting(name: SettingName, value: unknown) {
  switch (name) {
    case "sessionIdleMinutes":
      if (value !== 30) throw new Error("Invalid persisted sessionIdleMinutes");
      return value;
    case "retentionDays":
      if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 3650) throw new Error("Invalid persisted retentionDays");
      return value as number;
    case "passwordMinLength":
      if (!Number.isInteger(value) || (value as number) < 8 || (value as number) > 128) throw new Error("Invalid persisted passwordMinLength");
      return value as number;
    case "passwordHistoryCount": return integer(value, (n) => n >= 0 && n <= 24, name);
    case "passwordMaxAgeDays": return integer(value, (n) => n === 0 || (n >= 30 && n <= 730), name);
    case "lockoutAttempts": return integer(value, (n) => n === 0 || (n >= 3 && n <= 20), name);
    case "lockoutMinutes": return integer(value, (n) => n >= 1 && n <= 1440, name);
    case "passwordRequireMix":
    case "retentionAutomatic":
      return boolean(value, name);
    case "timeFormat":
      if (value !== "12-hour" && value !== "24-hour") throw new Error("Invalid persisted timeFormat");
      return value;
    case "defaultLanding":
      if (value !== "current-operational-day") throw new Error("Invalid persisted defaultLanding");
      return value;
    default:
      if (typeof value !== "string" || !value.trim()) throw new Error(`Invalid persisted ${name}`);
      return value;
  }
}

type SettingsOwner = Pick<Prisma.TransactionClient, "appSetting">;

/** Each company keeps its own settings; an installation-wide value (from before companies existed) is the fallback. */
export const companyKey = (companyId: string, key: string) => `company:${companyId}:${key}`;

@Injectable()
export class SettingsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async values(companyId: string, owner: SettingsOwner = this.prisma) {
    const keys = Object.values(KEY_BY_NAME);
    const rows = await owner.appSetting.findMany({ where: { key: { in: [...keys, ...keys.map((key) => companyKey(companyId, key))] } } });
    const byKey = new Map(rows.map((row) => [row.key, row.value]));
    const values = { ...SETTING_DEFAULTS };
    for (const name of Object.keys(KEY_BY_NAME) as SettingName[]) {
      const raw = byKey.get(companyKey(companyId, KEY_BY_NAME[name])) ?? byKey.get(KEY_BY_NAME[name]);
      if (raw !== undefined) (values as Record<string, unknown>)[name] = parseSetting(name, raw);
    }
    return values;
  }

  /** Password and sign-in rules; cheap enough to read on every sign-in. */
  async securityPolicy(companyId: string): Promise<SecurityPolicy> {
    const values = await this.values(companyId);
    return {
      passwordMinLength: values.passwordMinLength, passwordRequireMix: values.passwordRequireMix, passwordHistoryCount: values.passwordHistoryCount,
      passwordMaxAgeDays: values.passwordMaxAgeDays, lockoutAttempts: values.lockoutAttempts, lockoutMinutes: values.lockoutMinutes,
    };
  }

  async getAll(companyId: string) {
    const values = await this.values(companyId);
    return {
      general: {
        applicationName: values.applicationName, subtitle: values.subtitle, timezone: values.timezone,
        dateFormat: values.dateFormat, timeFormat: values.timeFormat, defaultLanding: values.defaultLanding,
      },
      security: {
        sessionIdleMinutes: values.sessionIdleMinutes, passwordMinLength: values.passwordMinLength, passwordRequireMix: values.passwordRequireMix,
        passwordHistoryCount: values.passwordHistoryCount, passwordMaxAgeDays: values.passwordMaxAgeDays,
        lockoutAttempts: values.lockoutAttempts, lockoutMinutes: values.lockoutMinutes,
      },
      retention: { retentionDays: values.retentionDays, retentionAutomatic: values.retentionAutomatic, attachmentRetention: "follows-parent" },
    };
  }

  updateGeneral(companyId: string, actorUserId: string, input: GeneralSettingsRequestDto, metadata: AuditMetadata) {
    return this.updateSection(companyId, actorUserId, "GENERAL", input, metadata);
  }

  updateSecurity(companyId: string, actorUserId: string, input: SecuritySettingsRequestDto, metadata: AuditMetadata) {
    return this.updateSection(companyId, actorUserId, "SECURITY", input, metadata);
  }

  updateRetention(companyId: string, actorUserId: string, input: RetentionSettingsRequestDto, metadata: AuditMetadata) {
    return this.updateSection(companyId, actorUserId, "RETENTION", input, metadata);
  }

  private async updateSection(companyId: string, actorUserId: string, section: "GENERAL" | "SECURITY" | "RETENTION", rawInput: object, metadata: AuditMetadata) {
    // Optional fields that were not sent arrive as undefined properties; they keep their current value.
    const input = Object.fromEntries(Object.entries(rawInput).filter(([, value]) => value !== undefined));
    return this.prisma.$transaction(async (tx) => {
      const beforeAll = await this.values(companyId, tx);
      for (const [name, value] of Object.entries(input) as Array<[SettingName, unknown]>) {
        const parsed = parseSetting(name, value);
        const key = companyKey(companyId, KEY_BY_NAME[name]);
        await tx.appSetting.upsert({
          where: { key },
          create: { key, value: parsed as Prisma.InputJsonValue, updatedByUserId: actorUserId },
          update: { value: parsed as Prisma.InputJsonValue, updatedByUserId: actorUserId },
        });
      }
      const afterAll = await this.values(companyId, tx);
      const names = Object.keys(input) as SettingName[];
      const before = Object.fromEntries(names.map((name) => [name, beforeAll[name]]));
      const after = Object.fromEntries(names.map((name) => [name, afterAll[name]]));
      await this.audit.write(tx, {
        companyId, actorUserId, action: `SETTING_${section}_UPDATED`, entityType: "AppSetting", entityId: section.toLowerCase(),
        before: before as Prisma.InputJsonValue, after: after as Prisma.InputJsonValue, metadata,
      });
      return this.getSection(section, afterAll);
    });
  }

  private getSection(section: "GENERAL" | "SECURITY" | "RETENTION", values: typeof SETTING_DEFAULTS) {
    if (section === "GENERAL") return {
      applicationName: values.applicationName, subtitle: values.subtitle, timezone: values.timezone,
      dateFormat: values.dateFormat, timeFormat: values.timeFormat, defaultLanding: values.defaultLanding,
    };
    if (section === "SECURITY") return {
        sessionIdleMinutes: values.sessionIdleMinutes, passwordMinLength: values.passwordMinLength, passwordRequireMix: values.passwordRequireMix,
        passwordHistoryCount: values.passwordHistoryCount, passwordMaxAgeDays: values.passwordMaxAgeDays,
        lockoutAttempts: values.lockoutAttempts, lockoutMinutes: values.lockoutMinutes,
      };
    return { retentionDays: values.retentionDays, retentionAutomatic: values.retentionAutomatic, attachmentRetention: "follows-parent" };
  }
}
