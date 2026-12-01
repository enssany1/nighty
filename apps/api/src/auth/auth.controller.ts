import { AllowDuringPasswordChange } from "../common/decorators/roles.decorator";
import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { ChangePasswordRequestDto, LoginRequestDto, SessionResponseDto, SwitchTeamRequestDto, TeamRoleDto, UserRoleDto } from "../common/dto/contracts";
import { AllowViewer } from "../common/decorators/roles.decorator";
import type { AuthenticatedSession } from "./auth.types";
import { Public } from "../common/decorators/public.decorator";
import { AuthService, SESSION_IDLE_MILLISECONDS } from "./auth.service";

export function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_IDLE_MILLISECONDS,
  };
}

@ApiTags("authentication")
@AllowViewer()
@Controller("auth")
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  private async response(session: AuthenticatedSession, csrfToken: string): Promise<SessionResponseDto> {
    const teams = await this.auth.accessibleTeams(session.user.id, session.user.companyId, session.user.role);
    const role = (value: string | null) => value === null ? null : TeamRoleDto[value as keyof typeof TeamRoleDto];
    return {
      userId: session.user.id,
      displayName: session.user.displayName,
      role: UserRoleDto[session.user.role],
      csrfToken,
      expiresAt: session.expiresAt.toISOString(),
      company: { id: session.company.id, name: session.company.name },
      team: session.team ? { ...session.team, role: role(session.team.role) } : null,
      teams: teams.map((team) => ({ ...team, role: role(team.role) })),
      companyAdmin: session.companyAdmin,
      teamAdmin: session.teamAdmin,
      mustChangePassword: session.user.mustChangePassword,
    };
  }

  @Public()
  @Post("login")
  async login(@Body() body: LoginRequestDto, @Res({ passthrough: true }) response: Response): Promise<SessionResponseDto> {
    const result = await this.auth.login(body.username, body.password);
    response.cookie("nighty_session", result.sessionToken, cookieOptions());
    return this.response(await this.auth.authenticate(result.sessionToken), result.csrfToken);
  }

  @ApiCookieAuth("nighty_session")
  @AllowDuringPasswordChange()
  @Get("me")
  async me(@Req() request: Request): Promise<SessionResponseDto> {
    const session = request.auth!;
    return this.response(session, await this.auth.rotateCsrf(session.sessionId));
  }

  @ApiCookieAuth("nighty_session")
  @Post("team")
  async switchTeam(@Req() request: Request, @Body() body: SwitchTeamRequestDto): Promise<SessionResponseDto> {
    const current = request.auth!;
    await this.auth.switchTeam(current.sessionId, current.user.id, current.user.companyId, current.user.role, body.teamId);
    const cookie = request.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith("nighty_session="));
    const token = decodeURIComponent(cookie?.slice("nighty_session=".length) ?? "");
    return this.response(await this.auth.authenticate(token), await this.auth.rotateCsrf(current.sessionId));
  }

  @ApiCookieAuth("nighty_session")
  @HttpCode(204)
  @AllowDuringPasswordChange()
  @Post("logout")
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    await this.auth.logout(request.auth!.sessionId);
    response.clearCookie("nighty_session", { ...cookieOptions(), maxAge: undefined });
  }

  @ApiCookieAuth("nighty_session")
  @AllowDuringPasswordChange()
  @Get("password-rules")
  passwordRules(@Req() request: Request) { return this.auth.passwordRules(request.auth!.user.id); }

  @ApiCookieAuth("nighty_session")
  @HttpCode(204)
  @AllowDuringPasswordChange()
  @Post("change-password")
  async changePassword(@Req() request: Request, @Body() body: ChangePasswordRequestDto, @Res({ passthrough: true }) response: Response): Promise<void> {
    await this.auth.changePassword(request.auth!.user.id, body.currentPassword, body.newPassword);
    response.clearCookie("nighty_session", { ...cookieOptions(), maxAge: undefined });
  }
}
