import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app/App";
import { ruleChecks } from "../auth/PasswordChangeForm";
import { applyAccent } from "../branding/Branding";
import { demoSession } from "../test/session";

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
afterEach(() => vi.restoreAllMocks());
const rules = { minLength: 14, requireMix: true, historyCount: 3, maxAgeDays: 90, expiresAt: null };

describe("company password rules and branding", () => {
  it("checks a new password against the company's rules as it is typed", () => {
    expect(ruleChecks("short", rules).filter((check) => !check.met).map((check) => check.label)).toEqual(["At least 14 characters", "A lowercase and an uppercase letter", "A digit", "A symbol"]);
    expect(ruleChecks("Night-Shift-2026", rules).every((check) => check.met)).toBe(true);
    expect(ruleChecks("anything at all", { ...rules, minLength: 8, requireMix: false })).toHaveLength(1);
  });

  it("keeps someone with a temporary password on the change screen and signs them out after the change", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) return reply(demoSession({ mustChangePassword: true }));
      if (url.endsWith("/auth/password-rules")) return reply(rules);
      if (url.endsWith("/auth/change-password") && init?.method === "POST") return reply(undefined, 204);
      if (url.includes("/branding")) return reply({ companyName: "Demo Bank", accentColor: null, logoVersion: null });
      return reply({ message: "Change your password to continue" }, 403);
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: /Choose a new password/ })).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "Temporary-Pass-1" } });
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "weak" } });
    const list = await screen.findByRole("list", { name: "Password rules" });
    expect(within(list).getByText("At least 14 characters").closest("li")).not.toHaveClass("met");
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "Night-Shift-2026" } });
    expect(within(list).getByText("At least 14 characters").closest("li")).toHaveClass("met");
    expect(within(list).getByText(/last 3 passwords/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "Night-Shift-2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and sign in again" }));
    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Password changed. Sign in with your new password.");
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/auth/change-password"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ currentPassword: "Temporary-Pass-1", newPassword: "Night-Shift-2026" });
  });

  it("shows the company's name and colour on the sign-in page of a single-company installation", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/branding/public")) return reply({ companyId: "c1", companyName: "Bank of Muscat Demo", accentColor: "#1f4e8c", logoVersion: null });
      return reply({ message: "Authentication required" }, 401);
    });
    render(<App />);
    expect(await screen.findByRole("region", { name: "Bank of Muscat Demo" })).toBeInTheDocument();
    await waitFor(() => expect(document.documentElement.style.getPropertyValue("--green")).toBe("#1f4e8c"));
    applyAccent(null);
    expect(document.documentElement.style.getPropertyValue("--green")).toBe("");
  });

  it("derives darker and softer shades from the accent colour", () => {
    const root = document.createElement("div");
    applyAccent("#1f4e8c", root);
    expect(root.style.getPropertyValue("--green-dark")).toBe("#173b69");
    expect(root.style.getPropertyValue("--green-soft")).toBe("#e4eaf1");
  });
});
