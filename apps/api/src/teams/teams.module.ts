import { Module } from "@nestjs/common";
import { ShiftsModule } from "../shifts/shifts.module";
import { TeamsController } from "./teams.controller";
import { TeamsService } from "./teams.service";

@Module({
  imports: [ShiftsModule],
  controllers: [TeamsController],
  providers: [TeamsService],
})
export class TeamsModule {}
