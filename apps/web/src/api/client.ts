export type Role = "OWNER" | "ADMIN" | "OPERATOR";
export type TeamRole = "LEAD" | "MEMBER" | "VIEWER";
export interface TeamAccess { id: string; name: string; timezone: string; role: TeamRole | null; }
export interface Session {
  userId: string; displayName: string; role: Role; csrfToken: string; expiresAt: string;
  company: { id: string; name: string };
  /** The team the person is working in; null when they are not in any team yet. */
  team: TeamAccess | null;
  teams: TeamAccess[];
  companyAdmin: boolean;
  /** Company administrator, or lead of the active team. */
  teamAdmin: boolean;
  /** A temporary or expired password must be replaced before anything else. */
  mustChangePassword: boolean;
}
export const companyRoleLabel: Record<Role, string> = { OWNER: "Owner", ADMIN: "Administrator", OPERATOR: "Member" };
export const teamRoleLabel: Record<TeamRole, string> = { LEAD: "Lead", MEMBER: "Member", VIEWER: "Viewer" };
/** What the person is in the active team, in one word, for the account card and switcher. */
export function sessionRoleLabel(session: Session) {
  if (session.team?.role) return teamRoleLabel[session.team.role];
  return companyRoleLabel[session.role];
}
let csrfToken = "";
export function setCsrfToken(value?: string) { csrfToken = value ?? ""; }
function messageFrom(body: unknown, fallback: string) { if (body && typeof body === "object" && "message" in body) { const value = (body as { message: unknown }).message; if (Array.isArray(value)) return value.join(". "); if (typeof value === "string") return value; } return fallback; }
export class ApiError extends Error { constructor(public readonly status: number, message: string) { super(message); } }
export function appUrl(path: string, baseUrl = import.meta.env.BASE_URL) {
  const base = baseUrl === "/" ? "" : baseUrl.replace(/\/$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set("content-type", "application/json");
  if (csrfToken && init.method && init.method !== "GET" && init.method !== "HEAD") headers.set("x-csrf-token", csrfToken);
  const response = await fetch(appUrl(`/api${path}`), { ...init, headers, credentials: "include" });
  if (!response.ok) { let body: unknown; try { body = await response.json(); } catch { body = undefined; } if (response.status === 401 && path !== "/auth/login" && path !== "/auth/me") window.dispatchEvent(new Event("nighty:unauthorized")); throw new ApiError(response.status, messageFrom(body, response.status === 401 ? "Your session has expired" : "Request failed")); }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
export function jsonBody(value: unknown): Pick<RequestInit, "body"> { return { body: JSON.stringify(value) }; }

