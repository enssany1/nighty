import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TeamNotifications } from "./TeamNotifications";

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
afterEach(() => vi.restoreAllMocks());
const base = { emailConfigured: false, teamsWebhook: null, teamsOnHandover: true, emailIncomingShift: false, emailLeads: false, digestEnabled: false, digestHour: 7, digestMinDays: 2, membersWithoutEmail: 2 };

describe("team notifications", () => {
  it("connects a Teams channel, explains missing email setup, and shows deliveries", async () => {
    const status = vi.fn();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith("/teams-webhook") && init?.method === "PUT") return reply({ ...base, teamsWebhook: "prod-1.westeurope.logic.azure.com …abc123" });
      if (url.endsWith("/log")) return reply([{ id: "n1", event: "HANDOVER", channel: "EMAIL", recipient: "marcus@bank.om", subject: "s", status: "FAILED", attempts: 5, lastError: "Connection refused", createdAt: "2026-11-18T05:00:00Z", sentAt: null }]);
      if (init?.method === "PUT") return reply({ ...base, teamsWebhook: "prod-1.westeurope.logic.azure.com …abc123", digestEnabled: true });
      return reply(base);
    });
    render(<TeamNotifications teamId="t1" teamName="Operations" timezone="Asia/Muscat" onStatus={status} />);
    expect(await screen.findByText(/Email is not set up on this server yet/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /people starting the next shift/ })).toBeDisabled();
    expect(screen.getByText(/2 members have no email address yet/)).toBeInTheDocument();
    expect(screen.getByText("Connection refused")).toBeInTheDocument();
    expect(screen.getByText(/Failed · 5 attempts/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Channel webhook address"), { target: { value: "https://prod-1.westeurope.logic.azure.com/workflows/abc123" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText(/Connected to/)).toBeInTheDocument();
    expect(status).toHaveBeenCalledWith("Microsoft Teams channel connected. Send a test to check it.");

    fireEvent.click(screen.getByRole("checkbox", { name: /Remind the channel and the leads/ }));
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /Remind the channel and the leads/ })).toBeChecked());
    const put = fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/teams/t1/notifications") && init?.method === "PUT").at(-1);
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ digestEnabled: true });
    expect(screen.getByText(/team's time zone, Asia\/Muscat/)).toBeInTheDocument();
  });
});
