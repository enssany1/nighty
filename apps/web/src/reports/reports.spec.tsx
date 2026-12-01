import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoSession } from "../test/session";
import { ReportsWorkspace } from "./ReportsWorkspace";

const reply = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
afterEach(() => vi.restoreAllMocks());
const follow = { id: "f1", team: "Operations", text: "Check the ATM switch timeout", raisedBy: "Aisha", raisedOn: "2026-11-14", raisedShift: "Night", raisedAt: "2026-11-14 23:40", daysOpen: 4, handovers: 6, nowIn: "Morning, 2026-11-18" };
const shift = { team: "Operations", date: "2026-11-17", shift: "Night", hours: "23:00–07:00", status: "Handed over", openedAt: "", handedOverAt: "2026-11-18 07:02", people: "Daniel, Marcus", updates: 3, todosDone: 2, todosTotal: 3, followsRaised: 1, followsCompleted: 0, followsCarriedOver: 2 };

describe("reports", () => {
  it("shows open Follows with downloads for the active team, and all teams for administrators", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => String(input).includes("/reports/open-follows")
      ? reply({ title: "Open Follows", scope: "Operations", generatedAt: "2026-11-18T05:00:00Z", rows: [follow] })
      : reply({ title: "Handover activity", scope: "Operations", from: "2026-11-12", to: "2026-11-18", generatedAt: "2026-11-18T05:00:00Z", shifts: [shift], entries: [{}, {}, {}] }));
    render(<ReportsWorkspace session={demoSession()} onBack={() => undefined} />);
    const row = await screen.findByRole("row", { name: /Check the ATM switch timeout/ });
    expect(within(row).getByText("6")).toBeInTheDocument();
    expect(screen.getByText(/oldest open for/)).toHaveTextContent("1 open Follow · oldest open for 4 days");
    expect(screen.getByRole("link", { name: /Excel/ })).toHaveAttribute("href", "/api/reports/open-follows?scope=team&format=xlsx");
    fireEvent.change(screen.getByLabelText("Teams"), { target: { value: "company" } });
    expect(screen.getByRole("link", { name: /PDF/ })).toHaveAttribute("href", "/api/reports/open-follows?scope=company&format=pdf");
    fireEvent.click(screen.getByRole("tab", { name: /Handover activity/ }));
    expect(await screen.findByRole("row", { name: /Daniel, Marcus/ })).toBeInTheDocument();
    expect(screen.getByText(/handover · /)).toHaveTextContent("1 handover · 3 entries · to-dos 2/3 done");
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toMatch(/\/reports\/handovers\?scope=company&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
  });

  it("does not offer the all-teams report to people who are not company administrators", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => reply({ title: "Open Follows", scope: "Operations", generatedAt: "", rows: [] }));
    render(<ReportsWorkspace session={demoSession({ role: "OPERATOR", companyAdmin: false, teamAdmin: false })} onBack={() => undefined} />);
    expect(await screen.findByRole("heading", { name: "No open Follows" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Teams")).not.toBeInTheDocument();
  });
});
