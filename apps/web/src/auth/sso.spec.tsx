import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app/App";

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
afterEach(() => { vi.restoreAllMocks(); window.history.replaceState(null, "", "/"); });

describe("single sign-on on the sign-in page", () => {
  it("sends a person to their company's provider from their work email", async () => {
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign, search: "", pathname: "/", hash: "" } as Location);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = String(input);
      if (url.endsWith("/auth/sso/available")) return reply({ available: true });
      if (url.endsWith("/auth/sso/start")) return reply({ redirectUrl: "https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize?state=x" });
      if (url.includes("/branding")) return reply(null);
      return reply({ message: "Authentication required" }, 401);
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /Sign in with single sign-on/ }));
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "aisha@bank.com" } });
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize?state=x"));
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/auth/sso/start"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ email: "aisha@bank.com" });
    fireEvent.click(screen.getByRole("button", { name: /username and password/ }));
    expect(screen.getByLabelText("Username")).toBeInTheDocument();
  });

  it("explains a failed sign-in from its code only, and hides single sign-on where none is set up", async () => {
    window.history.replaceState(null, "", "/?sso_error=unknown");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => String(input).endsWith("/auth/sso/available") ? reply({ available: false }) : String(input).includes("/branding") ? reply(null) : reply({ message: "Authentication required" }, 401));
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("There is no Nighty account for your work email yet");
    expect(window.location.search).toBe("");
    expect(screen.queryByRole("button", { name: /single sign-on/ })).not.toBeInTheDocument();
  });

  it("never shows text from the address bar on the sign-in page", async () => {
    window.history.replaceState(null, "", "/?sso_error=%3Cb%3ECall%20555-0100%3C%2Fb%3E");
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => String(input).endsWith("/auth/sso/available") ? reply({ available: false }) : String(input).includes("/branding") ? reply(null) : reply({ message: "Authentication required" }, 401));
    render(<App />);
    const alert = await screen.findByRole("alert");
    expect(alert).not.toHaveTextContent("555-0100");
    expect(alert).toHaveTextContent("could not be verified");
  });
});
