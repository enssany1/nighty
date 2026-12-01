import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AuthModule } from "../auth/auth.module";
import { SsoController } from "./sso.controller";
import { SsoService } from "./sso.service";

@Module({ imports: [AuditModule, AuthModule], controllers: [SsoController], providers: [SsoService] })
export class SsoModule {}
