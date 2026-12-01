import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../auth/AuthContext";
import { demoSession } from "../test/session";
import { OperationsSidebar } from "./OperationsSidebar";

afterEach(() => vi.restoreAllMocks());

function renderSidebar(onAddTag: (name: string) => Promise<string | null>, teamAdmin = true) {
  vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response("null", { status: 200, headers: { "content-type": "application/json" } })));
  const noop = () => undefined;
  render(<AuthProvider><OperationsSidebar session={demoSession({ teamAdmin })} selectedDate="2026-11-18" tags={[]} activeTagId={null} closeLabel="Collapse left menu"
    onClose={noop} onDate={noop} onSearch={noop} onReports={noop} onTag={noop} onAddTag={onAddTag} onProfile={noop} onLogout={noop} /></AuthProvider>);
}

describe("adding a Tag", () => {
  it("adds a Tag from an inline form, without a browser pop-up", async () => {
    const prompt = vi.spyOn(window, "prompt");
    const onAddTag = vi.fn().mockResolvedValue(null);
    renderSidebar(onAddTag);
    fireEvent.click(screen.getByRole("button", { name: "Add Tag" }));
    fireEvent.change(screen.getByLabelText("New Tag name"), { target: { value: "Network issues" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(onAddTag).toHaveBeenCalledWith("Network issues"));
    await waitFor(() => expect(screen.queryByLabelText("New Tag name")).not.toBeInTheDocument());
    expect(prompt).not.toHaveBeenCalled();
  });

  it("shows why a name cannot be used and keeps the form open", async () => {
    renderSidebar(vi.fn().mockResolvedValue("Tag name already exists"));
    fireEvent.click(screen.getByRole("button", { name: "Add Tag" }));
    fireEvent.change(screen.getByLabelText("New Tag name"), { target: { value: "issues" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Tag name already exists");
    expect(screen.getByLabelText("New Tag name")).toHaveValue("issues");
    fireEvent.keyDown(screen.getByLabelText("New Tag name"), { key: "Escape" });
    expect(screen.queryByLabelText("New Tag name")).not.toBeInTheDocument();
  });

  it("does not offer adding Tags to people who cannot manage them", () => {
    renderSidebar(vi.fn(), false);
    expect(screen.queryByRole("button", { name: "Add Tag" })).not.toBeInTheDocument();
  });
});
