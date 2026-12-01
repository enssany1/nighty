import { SetMetadata } from "@nestjs/common";
import { UserRole } from "../../generated/prisma/enums";

export const REQUIRED_ROLES = "nighty:required-roles";
/** Company roles. ADMIN also admits the company OWNER. */
export const Roles = (...roles: UserRole[]) => SetMetadata(REQUIRED_ROLES, roles);

export const TEAM_ADMIN = "nighty:team-admin";
/** Company administrators and leads of the active team. */
export const TeamAdmin = () => SetMetadata(TEAM_ADMIN, true);

export const ALLOW_VIEWER = "nighty:allow-viewer";
/** Writes a team Viewer may still make, such as signing out or changing their own password. */
export const AllowViewer = () => SetMetadata(ALLOW_VIEWER, true);

/** Routes a person may use while they still have to replace a temporary or expired password. */
export const PASSWORD_CHANGE_ALLOWED = "nighty:password-change-allowed";
export const AllowDuringPasswordChange = () => SetMetadata(PASSWORD_CHANGE_ALLOWED, true);

