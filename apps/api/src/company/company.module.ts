import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { CompanyController } from "./company.controller";
import { CompanyDataService } from "./company-data.service";

@Module({
  imports: [AuditModule],
  controllers: [CompanyController],
  providers: [CompanyDataService],
})
export class CompanyModule {}
