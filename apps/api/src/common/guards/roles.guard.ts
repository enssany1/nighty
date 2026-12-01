import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import type { UserRole } from "../../generated/prisma/enums";
import { ALLOW_VIEWER, PASSWORD_CHANGE_ALLOWED, REQUIRED_ROLES, TEAM_ADMIN } from "../decorators/roles.decorator";
import { PUBLIC_ROUTE } from "../decorators/public.decorator";
import { restrictToCompany } from "../../database/tenant-context";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, targets)) return true;
    const request = context.switchToHttp().getRequest<Request>();
    const auth = request.auth;
    if (!auth) throw new ForbiddenException("Insufficient role");
    // A temporary or expired password only opens the change-password screen.
    if (auth.user.mustChangePassword && !this.reflector.getAllAndOverride<boolean>(PASSWORD_CHANGE_ALLOWED, targets)) {
      throw new ForbiddenException("Change your password to continue");
    }


    const roles = this.reflector.getAllAndOverride<UserRole[]>(REQUIRED_ROLES, targets);
    if (roles?.length) {
      const effective: UserRole[] = auth.user.role === "OWNER" ? ["OWNER", "ADMIN"] : [auth.user.role];
      if (!roles.some((role) => effective.includes(role))) throw new ForbiddenException("Insufficient role");
    }
    if (this.reflector.getAllAndOverride<boolean>(TEAM_ADMIN, targets) && !auth.teamAdmin) {
      throw new ForbiddenException("Only team leads and company administrators can do this");
    }
    // Viewers can read a team but never change it.
    const viewerOnly = auth.team?.role === "VIEWER" && !auth.companyAdmin;
    if (viewerOnly && !SAFE_METHODS.has(request.method.toUpperCase()) && !this.reflector.getAllAndOverride<boolean>(ALLOW_VIEWER, targets)) {
      throw new ForbiddenException("Viewers can read this team but not change it");
    }
    // From here on the database shows only the caller's company.
    restrictToCompany(auth.company.id);
    return true;
  }
}
