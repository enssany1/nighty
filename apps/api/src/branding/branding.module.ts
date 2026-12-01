import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { BrandingController } from "./branding.controller";
import { BrandingService } from "./branding.service";

@Module({ imports: [AuditModule], controllers: [BrandingController], providers: [BrandingService] })
export class BrandingModule {}
