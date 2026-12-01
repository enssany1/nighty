import { Body, Controller, Delete, Get, Inject, Param, ParseUUIDPipe, Post, Put, Req } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { NotificationSettingsRequestDto, TeamsWebhookRequestDto } from "../common/dto/contracts";
import { NotificationsService } from "./notifications.service";

@ApiTags("notifications")
@ApiCookieAuth("nighty_session")
@Controller("teams/:teamId/notifications")
export class NotificationsController {
  constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService) {}

  @Get()
  settings(@Req() request: Request, @Param("teamId", ParseUUIDPipe) teamId: string) { return this.notifications.settings(request.auth!, teamId); }

  @Put()
  update(@Req() request: Request, @Param("teamId", ParseUUIDPipe) teamId: string, @Body() body: NotificationSettingsRequestDto) { return this.notifications.update(request.auth!, teamId, body); }

  @Put("teams-webhook")
  setWebhook(@Req() request: Request, @Param("teamId", ParseUUIDPipe) teamId: string, @Body() body: TeamsWebhookRequestDto) { return this.notifications.setTeamsWebhook(request.auth!, teamId, body.url); }

  @Delete("teams-webhook")
  removeWebhook(@Req() request: Request, @Param("teamId", ParseUUIDPipe) teamId: string) { return this.notifications.setTeamsWebhook(request.auth!, teamId, null); }

  @Post("test")
  test(@Req() request: Request, @Param("teamId", ParseUUIDPipe) teamId: string) { return this.notifications.sendTest(request.auth!, teamId); }

  @Get("log")
  log(@Req() request: Request, @Param("teamId", ParseUUIDPipe) teamId: string) { return this.notifications.log(request.auth!, teamId); }
}
