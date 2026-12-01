import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { NotificationsService } from "./notifications.service";

/** Every 30 seconds: queue any daily reminders that are due, then send what is waiting. */
@Injectable()
export class NotificationsScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === "test" || process.env.NOTIFICATIONS_WORKER === "off") return;
    this.timer = setInterval(() => void this.tick(), 30_000);
    this.timer.unref();
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.notifications.queueDigests();
      await this.notifications.deliverDue();
    } catch (error) {
      this.logger.error(`Notification delivery failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.busy = false;
    }
  }
}
