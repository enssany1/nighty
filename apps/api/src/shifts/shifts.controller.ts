import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Req } from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { ReorderShiftsRequestDto, SaveShiftDefinitionRequestDto } from "../common/dto/contracts";
import { TeamAdmin } from "../common/decorators/roles.decorator";
import { teamId } from "../common/tenancy";
import { OperationalDayService } from "../operations/operational-day.service";
import { ShiftsService } from "./shifts.service";

@ApiTags("shifts")
@ApiCookieAuth("nighty_session")
@Controller("shifts")
export class ShiftsController {
  constructor(@Inject(ShiftsService) private readonly shifts: ShiftsService) {}

  @Get()
  list(@Req() request: Request) { return this.shifts.list(teamId(request)); }

  @TeamAdmin()
  @Post()
  create(@Req() request: Request, @Body() body: SaveShiftDefinitionRequestDto) {
    return this.shifts.create(teamId(request), request.auth!.user.id, body);
  }

  @TeamAdmin()
  @Patch(":id")
  update(@Req() request: Request, @Param("id") id: string, @Body() body: SaveShiftDefinitionRequestDto) {
    return this.shifts.update(teamId(request), request.auth!.user.id, id, body);
  }

  @TeamAdmin()
  @Post("reorder")
  reorder(@Req() request: Request, @Body() body: ReorderShiftsRequestDto) {
    return this.shifts.reorder(teamId(request), request.auth!.user.id, body.shiftIds);
  }

  @TeamAdmin()
  @Delete(":id")
  delete(@Req() request: Request, @Param("id") id: string) {
    return this.shifts.delete(teamId(request), request.auth!.user.id, id);
  }
}

@ApiTags("operations")
@ApiCookieAuth("nighty_session")
@Controller("operational-days")
export class OperationalDaysController {
  constructor(@Inject(OperationalDayService) private readonly days: OperationalDayService) {}

  @Get("current")
  current(@Req() request: Request) { return this.days.current(teamId(request)); }

  @TeamAdmin()
  @Post(":date/materialize")
  materialize(@Req() request: Request, @Param("date") date: string) { return this.days.materialize(teamId(request), date); }
}
