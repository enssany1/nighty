import type { Session } from "../api/client";

/** A signed-in company owner who leads the "Operations" team, as the API returns it. */
export function demoSession(overrides: Partial<Session> = {}): Session {
  const team = { id: "team-1", name: "Operations", timezone: "Asia/Muscat", role: "LEAD" as const };
  return {
    userId: "u1", displayName: "Aisha", role: "OWNER", csrfToken: "csrf", expiresAt: "2026-11-13T20:00:00Z",
    company: { id: "company-1", name: "Demo Bank" }, team, teams: [team], companyAdmin: true, teamAdmin: true, mustChangePassword: false,
    ...overrides,
  };
}
