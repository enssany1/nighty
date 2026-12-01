import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Req } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { CreateUserRequestDto, UpdateProfileRequestDto, UpdateUserRequestDto } from "../common/dto/contracts";
import { Roles } from "../common/decorators/roles.decorator";
import { UserRole } from "../generated/prisma/enums";
import { UsersService } from "./users.service";
import { AllowViewer } from "../common/decorators/roles.decorator";
import { companyId, teamId } from "../common/tenancy";

@ApiTags("users")
@ApiCookieAuth("nighty_session")
@Roles(UserRole.ADMIN)
@Controller("users")
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get()
  list(@Req() request: Request) { return this.users.list(companyId(request)); }

  @Post()
  create(@Req() request: Request, @Body() body: CreateUserRequestDto) {
    return this.users.createUser(companyId(request), request.auth!.team?.id ?? null, request.auth!.user.id, request.auth!.user.role, body);
  }

  @Patch(":id")
  update(@Req() request: Request, @Param("id") id: string, @Body() body: UpdateUserRequestDto) {
    return this.users.updateUser(companyId(request), request.auth!.user.id, request.auth!.user.role, id, body);
  }

  @Post(":id/reset-password")
  resetPassword(@Req() request: Request, @Param("id") id: string) {
    return this.users.resetPassword(companyId(request), request.auth!.user.id, id);
  }

  @Post(":id/unlock")
  unlock(@Req() request: Request, @Param("id") id: string) {
    return this.users.unlock(companyId(request), request.auth!.user.id, id);
  }

  @Delete(":id")
  delete(@Req() request: Request, @Param("id") id: string) {
    return this.users.deleteUser(companyId(request), request.auth!.user.id, request.auth!.user.role, id);
  }
}

@ApiTags("profile")
@ApiCookieAuth("nighty_session")
@AllowViewer()
@Controller("profile")
export class ProfileController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get()
  get(@Req() request: Request) { return this.users.getProfile(request.auth!.user.id); }

  @Patch()
  update(@Req() request: Request, @Body() body: UpdateProfileRequestDto) {
    return this.users.updateProfile(request.auth!.user.id, body.displayName, body.email);
  }
}

@ApiTags("team")
@ApiCookieAuth("nighty_session")
@Controller("team")
export class TeamController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Get()
  list(@Req() request: Request) { return this.users.listTeam(teamId(request)); }
}
