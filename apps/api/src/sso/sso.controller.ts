import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Put, Req, Res } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { Public } from "../common/decorators/public.decorator";
import { Roles } from "../common/decorators/roles.decorator";
import { SsoSettingsRequestDto, SsoStartRequestDto } from "../common/dto/contracts";
import { UserRole } from "../generated/prisma/enums";
import { PrismaService } from "../database/prisma.service";
import { requestMetadata } from "../audit/request-metadata";
import { cookieOptions } from "../auth/auth.controller";
import { publicUrl, redirectUri, SsoFailure, SsoService } from "./sso.service";

@ApiTags("single sign-on")
@Controller()
export class SsoController {
  constructor(@Inject(SsoService) private readonly sso: SsoService, @Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Whether the sign-in page should offer single sign-on at all. */
  @Public()
  @Get("auth/sso/available")
  async available() {
    if (!redirectUri()) return { available: false };
    return { available: (await this.prisma.companySso.count({ where: { enabled: true, company: { status: "ACTIVE" } } })) > 0 };
  }

  @Public()
  @HttpCode(200)
  @Post("auth/sso/start")
  start(@Body() body: SsoStartRequestDto) { return this.sso.start(body.email); }

  @Public()
  @Get("auth/sso/callback")
  async callback(@Req() request: Request, @Res() response: Response) {
    const app = `${publicUrl() ?? ""}/`;
    const query = request.originalUrl.includes("?") ? request.originalUrl.slice(request.originalUrl.indexOf("?") + 1) : "";
    try {
      const result = await this.sso.callback(query, requestMetadata(request));
      if (result.test) { response.redirect(302, `${app}?sso_test=ok`); return; }
      response.cookie("nighty_session", result.session.sessionToken, cookieOptions());
      response.redirect(302, app);
    } catch (error) {
      // Only a short code travels back to the sign-in page, never free text, so a crafted link cannot put words on it.
      const code = error instanceof SsoFailure ? error.code : "invalid";
      response.redirect(302, `${app}?sso_error=${encodeURIComponent(code)}`);
    }
  }

  @ApiCookieAuth("nighty_session")
  @Roles(UserRole.ADMIN)
  @Get("settings/sso")
  async settings(@Req() request: Request) {
    const lastTest = await this.prisma.auditEvent.findFirst({ where: { companyId: request.auth!.user.companyId, action: "SSO_TESTED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true, after: true } });
    return { ...(await this.sso.settings(request.auth!)), lastTest: lastTest ? { at: lastTest.createdAt.toISOString(), email: (lastTest.after as { email?: string } | null)?.email ?? null } : null };
  }

  @ApiCookieAuth("nighty_session")
  @Roles(UserRole.ADMIN)
  @Put("settings/sso")
  save(@Req() request: Request, @Body() body: SsoSettingsRequestDto) { return this.sso.save(request.auth!, body, requestMetadata(request)); }

  @ApiCookieAuth("nighty_session")
  @Roles(UserRole.ADMIN)
  @Delete("settings/sso")
  remove(@Req() request: Request) { return this.sso.remove(request.auth!, requestMetadata(request)); }

  @ApiCookieAuth("nighty_session")
  @Roles(UserRole.ADMIN)
  @HttpCode(200)
  @Post("settings/sso/test")
  test(@Req() request: Request) { return this.sso.start(null, request.auth!); }
}
