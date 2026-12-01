import { attachmentIdsIn, extractPlainText, validateEditorDocument } from "./editor-document";

const text = (value: string, marks?: unknown[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const doc = (...content: unknown[]) => ({ type: "doc", content });

describe("editor document rules", () => {
  it("accepts headings, lists, quotes, code, dividers and palette colours", () => {
    const value = doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Status")] },
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("Restored", [{ type: "textStyle", attrs: { color: "#448361", backgroundColor: null } }])] }] }] },
      { type: "horizontalRule" },
      { type: "blockquote", content: [{ type: "paragraph", content: [text("Vendor note", [{ type: "textStyle", attrs: { backgroundColor: "#fbf3db" } }])] }] },
      { type: "codeBlock", content: [text("ERR 504")] },
    );
    expect(() => validateEditorDocument(value)).not.toThrow();
    expect(extractPlainText(value)).toBe("Status\nRestored\n\nVendor note\n\nERR 504");
  });

  it("rejects colours outside the palette, other style attributes and unsafe links", () => {
    expect(() => validateEditorDocument(doc({ type: "paragraph", content: [text("x", [{ type: "textStyle", attrs: { color: "#123456" } }])] }))).toThrow("text style");
    expect(() => validateEditorDocument(doc({ type: "paragraph", content: [text("x", [{ type: "textStyle", attrs: { fontFamily: "serif" } }])] }))).toThrow("text style");
    expect(() => validateEditorDocument(doc({ type: "paragraph", content: [text("x", [{ type: "link", attrs: { href: "javascript:alert(1)" } }])] }))).toThrow("links");
    expect(() => validateEditorDocument(doc({ type: "paragraph", content: [text("x", [{ type: "link", attrs: { href: "https://status.example.com" } }])] }))).not.toThrow();
  });

  describe("images and files placed in the text", () => {
    const id = "5f0c2a4e-8b1d-4c3a-9e2f-1a2b3c4d5e6f";
    const doc = (attrs: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "See " }, { type: "attachment", attrs, ...extra }, { type: "text", text: " for the error" }] }] });

    it("accepts an attachment named by id, and lists the ids", () => {
      expect(() => validateEditorDocument(doc({ id, kind: "image", name: "screen.png" }))).not.toThrow();
      expect(attachmentIdsIn(doc({ id: id.toUpperCase(), kind: "file", name: "log.txt" }))).toEqual([id]);
      expect(extractPlainText(doc({ id, kind: "file", name: "log.txt" }))).toBe("See  log.txt  for the error");
      expect(extractPlainText(doc({ id, kind: "image", name: "screen.png" }))).toBe("See  screen.png  for the error");
    });

    it("never accepts an address, an unfinished upload or anything else in its place", () => {
      for (const attrs of [
        { id, kind: "image", name: "x", src: "https://evil.example/x.png" },
        { id: "not-a-uuid", kind: "image", name: "x" },
        { id, kind: "video", name: "x" },
        { id, kind: "image", name: "x", pendingKey: "upload-1" },
        { id, kind: "image", name: "x".repeat(256) },
      ]) expect(() => validateEditorDocument(doc(attrs))).toThrow("Editor attachment is not valid");
      expect(() => validateEditorDocument(doc({ id, kind: "file", name: "x" }, { content: [{ type: "text", text: "hidden" }] }))).toThrow("Editor attachment is not valid");
    });
  });
});
