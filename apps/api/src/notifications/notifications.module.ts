import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { NotificationsController } from "./notifications.controller";
import { NotificationsScheduler } from "./notifications.scheduler";
import { NotificationsService } from "./notifications.service";
import { httpTeamsSender, MAIL_SENDER, smtpSender, TEAMS_SENDER } from "./senders";

@Module({
  imports: [AuditModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService, NotificationsScheduler,
    { provide: MAIL_SENDER, useFactory: () => smtpSender() },
    { provide: TEAMS_SENDER, useValue: httpTeamsSender },
  ],
  exports: [NotificationsService, NotificationsScheduler],
})
export class NotificationsModule {}
