import { Node, mergeAttributes, type Editor } from "@tiptap/react";
import { appUrl } from "../api/client";

export type AttachmentKind = "image" | "file";
export interface AttachmentAttrs { id: string | null; kind: AttachmentKind; name: string; pendingKey: string | null; }

export const attachmentUrl = (id: string) => appUrl(`/api/attachments/${id}/download`);

/**
 * An image or file sitting where the author put it in the text. While it uploads it carries a
 * pendingKey and no id; once the server has it, the id replaces the key. Only the id is saved,
 * never an address, and the server checks the id belongs to the same entry.
 */
export const AttachmentNode = Node.create({
  name: "attachment",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      id: { default: null, parseHTML: (element) => element.getAttribute("data-attachment-id"), renderHTML: (attrs) => (attrs.id ? { "data-attachment-id": attrs.id } : {}) },
      kind: { default: "file", parseHTML: (element) => element.getAttribute("data-kind") === "image" ? "image" : "file", renderHTML: (attrs) => ({ "data-kind": attrs.kind }) },
      name: { default: "", parseHTML: (element) => element.getAttribute("data-name") ?? "", renderHTML: (attrs) => ({ "data-name": attrs.name }) },
      // Only meaningful in this browser while the upload runs; it is removed before saving.
      pendingKey: { default: null, parseHTML: (element) => element.getAttribute("data-pending-key"), renderHTML: (attrs) => (attrs.pendingKey ? { "data-pending-key": attrs.pendingKey } : {}) },
    };
  },
  parseHTML() { return [{ tag: "span[data-attachment]" }]; },
  renderHTML({ node, HTMLAttributes }) {
    const attrs = node.attrs as AttachmentAttrs;
    const base = mergeAttributes(HTMLAttributes, { "data-attachment": "", class: `editor-attachment ${attrs.kind}${attrs.id ? "" : " uploading"}`, contenteditable: "false" });
    if (!attrs.id) return ["span", base, `Uploading ${attrs.name}…`];
    if (attrs.kind === "image") return ["span", base, ["img", { src: attachmentUrl(attrs.id), alt: attrs.name }]];
    return ["span", base, ["a", { href: attachmentUrl(attrs.id), download: attrs.name }, `📎 ${attrs.name}`]];
  },
  renderText({ node }) { return (node.attrs as AttachmentAttrs).kind === "file" ? ` ${(node.attrs as AttachmentAttrs).name} ` : ""; },
});

/** Every attachment still waiting for its upload, with its position in the document. */
export function pendingAttachments(state: Editor["state"]) {
  const found: Array<{ pos: number; attrs: AttachmentAttrs }> = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name === "attachment" && node.attrs.pendingKey) found.push({ pos, attrs: node.attrs as AttachmentAttrs });
  });
  return found;
}

type JsonNode = { type?: string; attrs?: Record<string, unknown>; content?: JsonNode[] };
/** The document as it can be saved: uploads still in progress are left out until they have an id. */
export function withoutPendingAttachments<T>(input: T): T {
  const node = input as JsonNode | undefined;
  if (!node) return input;
  const content = node.content?.filter((child) => !(child.type === "attachment" && !child.attrs?.id)).map((child) => withoutPendingAttachments(child));
  const attrs = node.type === "attachment" && node.attrs ? { id: node.attrs.id, kind: node.attrs.kind, name: node.attrs.name } : node.attrs;
  return { ...node, ...(attrs ? { attrs } : {}), ...(content ? { content } : {}) } as T;
}

/** For a post's first save, before its files exist: each waiting image or file is written as its name. */
export function pendingAsText<T>(input: T): T {
  const node = input as JsonNode | undefined;
  if (!node) return input;
  const content = node.content?.map((child) => child.type === "attachment" && !child.attrs?.id ? { type: "text", text: ` ${String(child.attrs?.name ?? "file")} ` } as JsonNode : pendingAsText(child));
  return { ...node, ...(content ? { content } : {}) } as T;
}
