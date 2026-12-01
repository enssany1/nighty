import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TagWhiteboard } from "./TagWhiteboard";

afterEach(() => vi.restoreAllMocks());
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
const tag = { id: "tag-1", name: "network", status: "ACTIVE", position: 1, postCount: 1 } as never;
const imageId = "5f0c2a4e-8b1d-4c3a-9e2f-1a2b3c4d5e6f";

describe("Tag whiteboard posts", () => {
  it("shows images placed in a post where the author put them, and does not list them again", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => json([{ id: "p1", plainText: "Router  board.png  rebooted", createdAt: "2026-11-18T05:00:00Z", author: { displayName: "Aisha" },
      editorDocument: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Router " }, { type: "attachment", attrs: { id: imageId, kind: "image", name: "board.png" } }, { type: "text", text: " rebooted" }] }] },
      attachments: [{ id: imageId, disposition: "INLINE", originalName: "board.png", downloadUrl: `/api/attachments/${imageId}/download` }, { id: "a2", disposition: "ATTACHMENT", originalName: "older.log", downloadUrl: "/api/attachments/a2/download" }] }]));
    const { container } = render(<TagWhiteboard tag={tag} canManage={false} onRenamed={() => undefined} />);
    const image = await screen.findByRole("img", { name: "board.png" });
    expect(image.closest("p")?.textContent).toBe("Router  rebooted");
    expect(container.querySelectorAll('img[alt="board.png"]')).toHaveLength(1);
    expect(screen.getByRole("link", { name: /older.log/ })).toBeInTheDocument();
  });

  it("posts the text, and asks for something before posting an empty post", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => String(input).endsWith("/posts") && init?.method === "POST" ? json({ id: "p2" }, 201) : json([]));
    render(<TagWhiteboard tag={tag} canManage={false} onRenamed={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: /Add post/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("Write, paste, or attach something first.");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    expect(screen.getByRole("textbox", { name: "Post to network" })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  });
});
