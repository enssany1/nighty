import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app/App";
import { AuthProvider, useAuth } from "../auth/AuthContext";
import { TeamSwitcher } from "../operations/TeamSwitcher";
import { demoSession } from "../test/session";
import type { TeamAccess } from "../api/client";
import { SettingsWorkspace } from "./SettingsWorkspace";

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
afterEach(() => vi.restoreAllMocks());

const operations = { id: "team-1", name: "Operations", timezone: "Asia/Muscat", role: "LEAD" as const };
const cards = { id: "team-2", name: "Card Operations", timezone: "Asia/Muscat", role: "MEMBER" as const };
const summary = (team: TeamAccess, extra = {}) => ({ id: team.id, name: team.name, timezone: team.timezone, dayRollover: "AUTOMATIC", memberCount: 3, leads: ["Aisha"], openFollows: 2, shifts: [], activeShift: { name: "Night", startMinute: 1380, endMinute: 420 }, myRole: team.role, canManage: true, ...extra });

describe("teams", () => {
  it("switches the active team from the sidebar and keeps the new CSRF token", async () => {
    const session = demoSession({ teams: [cards, operations] });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((request, init) => {
      const url = String(request);
      if (url.endsWith("/auth/me")) return reply(session);
      if (url.endsWith("/auth/team") && init?.method === "POST") return reply({ ...session, team: cards, csrfToken: "csrf-2" }, 201);
      return reply({});
    });
    function Harness() { return <AuthProvider><SwitcherFromAuth /></AuthProvider>; }
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: /Team: Operations/ }));
    const list = screen.getByRole("listbox", { name: "Teams" });
    expect(within(list).getByRole("option", { name: /Operations.*Lead/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(within(list).getByRole("option", { name: /Card Operations.*Member/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Team: Card Operations/ })).toBeInTheDocument());
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/auth/team"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ teamId: "team-2" });
  });

  it("shows a team lead only the sections for their team", async () => {
    const lead = demoSession({ role: "OPERATOR", companyAdmin: false, teamAdmin: true });
    vi.spyOn(globalThis, "fetch").mockImplementation((request) => {
      const url = String(request);
      if (url.endsWith("/teams")) return reply([summary(operations)]);
      if (url.endsWith("/members")) return reply([{ userId: "u1", username: "aisha", displayName: "Aisha", status: "ACTIVE", teamRole: "LEAD" }, { userId: "u3", username: "daniel", displayName: "Daniel", status: "ACTIVE", teamRole: "VIEWER" }]);
      if (url.endsWith("/candidates")) return reply([{ id: "u4", username: "ethan", displayName: "Ethan" }]);
      if (url.includes("/settings") || url.includes("/users") || url.includes("/audit")) return reply({ message: "Forbidden" }, 403);
      return reply([]);
    });
    render(<AuthProvider><SettingsWorkspace session={lead} onBack={() => undefined} /></AuthProvider>);
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getAllByRole("button").map((button) => button.textContent)).toEqual(["Team & members", "Shifts", "Tags"]);
    expect(await screen.findByRole("combobox", { name: "Team role for Daniel" })).toHaveValue("VIEWER");
    expect(screen.getByRole("option", { name: "Ethan (@ethan)" })).toBeInTheDocument();
  });

  it("gives a company administrator a Teams directory with a create form", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((request, init) => {
      const url = String(request);
      if (url.endsWith("/teams") && init?.method === "POST") return reply({ id: "team-3", name: "Payments" }, 201);
      if (url.endsWith("/teams")) return reply([summary(operations), summary(cards, { leads: [] })]);
      if (url.endsWith("/auth/me")) return reply(demoSession());
      if (url.includes("/audit")) return reply({ items: [] });
      if (url.includes("/settings")) return reply({ general: {}, security: {}, retention: {} });
      return reply([]);
    });
    render(<AuthProvider><SettingsWorkspace session={demoSession()} onBack={() => undefined} /></AuthProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Teams" }));
    expect(await screen.findByRole("heading", { name: "Card Operations" })).toBeInTheDocument();
    expect(screen.getByText("No lead yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New team/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Team name" }), { target: { value: "Payments" } });
    fireEvent.click(screen.getByRole("radio", { name: /Two shifts/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create team" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Payments is ready"));
    const call = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith("/teams") && init?.method === "POST");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ name: "Payments", timezone: "Asia/Muscat", template: "TWO_SHIFTS" });
  });

  it("tells a person without a team who can add them", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => reply(demoSession({ role: "OPERATOR", companyAdmin: false, teamAdmin: false, team: null, teams: [] })));
    render(<App />);
    expect(await screen.findByRole("heading", { name: "You are not in a team yet" })).toBeInTheDocument();
    expect(screen.getByText(/Ask a team lead or an administrator at Demo Bank/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Create a team/ })).not.toBeInTheDocument();
  });
});

function SwitcherFromAuth() { const { session } = useAuth(); return session ? <TeamSwitcher session={session} /> : null; }
