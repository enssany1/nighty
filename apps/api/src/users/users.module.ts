import { Module } from "@nestjs/common";
import { ProfileController, TeamController, UsersController } from "./users.controller";
import { UsersService } from "./users.service";
import { SettingsModule } from "../settings/settings.module";

@Module({
  imports: [SettingsModule],
  controllers: [UsersController, ProfileController, TeamController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
