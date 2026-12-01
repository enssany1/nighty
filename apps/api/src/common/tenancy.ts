import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { Request } from "express";
import type { TeamRole, UserRole } from "../generated/prisma/enums";
import type { ActiveTeam } from "../auth/auth.types";

export const isCompanyAdmin = (role: UserRole | string): boolean => role === "OWNER" || role === "ADMIN";

/** Team admins manage a team: company owners and administrators, and the team's own leads. */
export const isTeamAdmin = (companyRole: UserRole | string, teamRole: TeamRole | string | null | undefined): boolean =>
  isCompanyAdmin(companyRole) || teamRole === "LEAD";

/** The active team of the request. Every team-owned read and write goes through it. */
export function activeTeam(request: Request): ActiveTeam {
  const team = request.auth?.team;
  if (!team) throw new ConflictException("You are not a member of any team yet. Ask an administrator to add you to one.");
  return team;
}

export function teamId(request: Request): string {
  return activeTeam(request).id;
}

export function companyId(request: Request): string {
  const id = request.auth?.user.companyId;
  if (!id) throw new ForbiddenException("Company access required");
  return id;
}
