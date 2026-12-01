import { Module, type MiddlewareConsumer, type NestModule } from "@nestjs/common";
import { tenantMiddleware } from "./database/tenant-context";
import { AuthModule } from "./auth/auth.module";
import { DatabaseModule } from "./database/database.module";
import { HealthController } from "./health/health.controller";
import { UsersModule } from "./users/users.module";
import { ShiftsModule } from "./shifts/shifts.module";
import { EntriesModule } from "./entries/entries.module";
import { TagsModule } from "./tags/tags.module";
import { AttachmentsModule } from "./attachments/attachments.module";
import { AuditModule } from "./audit/audit.module";
import { SettingsModule } from "./settings/settings.module";
import { SearchModule } from "./search/search.module";
import { RetentionModule } from "./retention/retention.module";
import { TeamsModule } from "./teams/teams.module";
import { BrandingModule } from "./branding/branding.module";
import { ReportsModule } from "./reports/reports.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { SsoModule } from "./sso/sso.module";
import { CompanyModule } from "./company/company.module";

@Module({
  imports: [DatabaseModule, AuthModule, UsersModule, ShiftsModule, EntriesModule, TagsModule, AttachmentsModule, AuditModule, SettingsModule, SearchModule, RetentionModule, TeamsModule, BrandingModule, ReportsModule, NotificationsModule, SsoModule, CompanyModule],
  controllers: [HealthController]
})
export class AppModule implements NestModule {
  /** Every request runs in its own tenant context (row-level security); see database/tenant-context.ts. */
  configure(consumer: MiddlewareConsumer) { consumer.apply(tenantMiddleware).forRoutes("{*path}"); }
}
