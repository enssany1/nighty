import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Put, Req } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { CreateTeamRequestDto, SetTeamMemberRequestDto, UpdateTeamRequestDto } from "../common/dto/contracts";
import { Roles } from "../common/decorators/roles.decorator";
import { UserRole } from "../generated/prisma/enums";
import { TeamsService } from "./teams.service";

@ApiTags("teams")
@ApiCookieAuth("nighty_session")
@Controller("teams")
export class TeamsController {
  constructor(@Inject(TeamsService) private readonly teams: TeamsService) {}

  @Get()
  list(@Req() request: Request) { return this.teams.list(request.auth!); }

  @Roles(UserRole.ADMIN)
  @Post()
  create(@Req() request: Request, @Body() body: CreateTeamRequestDto) { return this.teams.create(request.auth!, body); }

  @Patch(":id")
  update(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateTeamRequestDto) {
    return this.teams.update(request.auth!, id, body);
  }

  @Get(":id/members")
  members(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) { return this.teams.members(request.auth!, id); }

  @Get(":id/candidates")
  candidates(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string) { return this.teams.candidates(request.auth!, id); }

  @Put(":id/members/:userId")
  setMember(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string, @Param("userId", ParseUUIDPipe) userId: string, @Body() body: SetTeamMemberRequestDto) {
    return this.teams.setMember(request.auth!, id, userId, body.role);
  }

  @Delete(":id/members/:userId")
  @HttpCode(204)
  removeMember(@Req() request: Request, @Param("id", ParseUUIDPipe) id: string, @Param("userId", ParseUUIDPipe) userId: string) {
    return this.teams.removeMember(request.auth!, id, userId);
  }
}
