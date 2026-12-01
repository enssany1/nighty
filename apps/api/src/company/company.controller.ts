import { Controller, Get, Inject, Req, Res } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { Roles } from "../common/decorators/roles.decorator";
import { companyId } from "../common/tenancy";
import { requestMetadata } from "../audit/request-metadata";
import { UserRole } from "../generated/prisma/enums";
import { CompanyDataService } from "./company-data.service";

@ApiTags("company")
@ApiCookieAuth("nighty_session")
@Controller("company")
export class CompanyController {
  constructor(@Inject(CompanyDataService) private readonly data: CompanyDataService) {}

  /** Everything the company has in Nighty, as a ZIP of JSON files and attachments. Owners only. */
  @Roles(UserRole.OWNER)
  @Get("export")
  async export(@Req() request: Request, @Res() response: Response) {
    const id = companyId(request);
    response.setHeader("Content-Type", "application/zip");
    response.setHeader("Content-Disposition", `attachment; filename="nighty-export-${new Date().toISOString().slice(0, 10)}.zip"`);
    response.setHeader("Cache-Control", "no-store");
    await this.data.exportTo(id, request.auth!.user.id, response, requestMetadata(request));
  }
}
