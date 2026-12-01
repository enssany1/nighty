import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service";
import { companyKey, SettingsService } from "../settings/settings.service";
import { RetentionService } from "./retention.service";

const CHECK_EVERY_MILLISECONDS = 60 * 60 * 1000;
const RUN_EVERY_MILLISECONDS = 23 * 60 * 60 * 1000;
const LAST_RUN_KEY = "retentionLastAutomaticRun";

/** Runs each company's retention once a day when the company has turned automatic cleanup on. */
@Injectable()
export class RetentionScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RetentionScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(RetentionService) private readonly retention: RetentionService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === "test" || process.env.RETENTION_SCHEDULER === "off") return;
    this.timer = setInterval(() => void this.runDue(), CHECK_EVERY_MILLISECONDS);
    this.timer.unref();
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** Runs every company that is due; returns the companies that ran. */
  async runDue(now: Date = new Date()): Promise<string[]> {
    if (this.running) return [];
    this.running = true;
    const ran: string[] = [];
    try {
      const companies = await this.prisma.company.findMany({ where: { status: "ACTIVE" }, select: { id: true } });
      for (const { id } of companies) {
        const settings = await this.settings.getAll(id);
        if (!settings.retention.retentionAutomatic) continue;
        const key = companyKey(id, LAST_RUN_KEY);
        const last = await this.prisma.appSetting.findUnique({ where: { key } });
        const lastRun = typeof last?.value === "string" ? new Date(last.value).getTime() : 0;
        if (now.getTime() - lastRun < RUN_EVERY_MILLISECONDS) continue;
        await this.prisma.appSetting.upsert({ where: { key }, create: { key, value: now.toISOString() }, update: { value: now.toISOString() } });
        try {
          await this.retention.run(id, null, {}, true);
          ran.push(id);
        } catch (error) {
          this.logger.error(`Automatic retention failed for company ${id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } finally {
      this.running = false;
    }
    return ran;
  }
}
