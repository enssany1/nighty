import type { TeamRole, UserRole } from "../generated/prisma/enums";

export interface ActiveTeam {
  id: string;
  name: string;
  timezone: string;
  /** The person's role in this team; null for a company administrator who is not a member. */
  role: TeamRole | null;
}

export interface AuthenticatedSession {
  sessionId: string;
  csrfDigest: string;
  expiresAt: Date;
  user: {
    id: string;
    displayName: string;
    role: UserRole;
    mustChangePassword: boolean;
    companyId: string;
  };
  company: { id: string; name: string };
  /** The team the person is working in; null when the company has no team they can open yet. */
  team: ActiveTeam | null;
  /** Company owners and administrators. */
  companyAdmin: boolean;
  /** Company administrators and the active team's leads: they manage the team's shifts, tags and members. */
  teamAdmin: boolean;
  /** The role used for shift writing rules: team admins may write on any active shift of their team. */
  writerRole: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedSession;
    }
  }
}
