import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../app/App";

afterEach(() => vi.restoreAllMocks());

it("does not tell a first-time visitor that their session expired", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => Promise.resolve(new Response(JSON.stringify(String(input).endsWith("/auth/me") ? { message: "Authentication required" } : String(input).endsWith("/auth/sso/available") ? { available: false } : null), { status: String(input).endsWith("/auth/me") ? 401 : 200, headers: { "content-type": "application/json" } })));
  render(<App />);
  expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
  expect(screen.queryByText(/session expired/)).not.toBeInTheDocument();
});
