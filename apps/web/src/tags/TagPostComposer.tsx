import { Image, Paperclip, Plus } from "@phosphor-icons/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { useRef, useState } from "react";
import { api, jsonBody } from "../api/client";
import { AttachmentNode, pendingAsText, pendingAttachments, withoutPendingAttachments, type AttachmentKind } from "../editor/AttachmentNode";

async function upload(postId: string, file: File, disposition: "INLINE" | "ATTACHMENT") {
  const body = new FormData(); body.append("file", file); body.append("parentType", "tagPost"); body.append("parentId", postId); body.append("disposition", disposition);
  return api<{ id: string }>("/attachments", { method: "POST", body });
}

/** Writes a Tag post; pasted, dropped or chosen images and files stay where the cursor was. */
export function TagPostComposer({ tagId, tagName, onPosted }: { tagId: string; tagName: string; onPosted(): void }) {
  const files = useRef(new Map<string, File>());
  const placeRef = useRef<(added: File[], at?: number) => void>(() => undefined);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);

  const editor = useEditor({
    extensions: [StarterKit, AttachmentNode, Placeholder.configure({ placeholder: "Write or paste anything…" })],
    editorProps: {
      attributes: { class: "tag-post-editor", "aria-label": `Post to ${tagName}`, role: "textbox", "aria-multiline": "true" },
      handlePaste: (view, event) => {
        const pasted = [...(event.clipboardData?.files ?? [])]; if (!pasted.length) return false;
        const selection = view.dom.ownerDocument.getSelection();
        let at: number | undefined;
        if (selection?.anchorNode && view.dom.contains(selection.anchorNode)) { try { at = view.posAtDOM(selection.anchorNode, selection.anchorOffset); } catch { at = undefined; } }
        placeRef.current(pasted, at); return true;
      },
      handleDrop: (view, event) => {
        const dropped = [...((event as DragEvent).dataTransfer?.files ?? [])]; if (!dropped.length) return false;
        event.preventDefault(); placeRef.current(dropped, view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY })?.pos); return true;
      },
    },
  });

  function place(added: File[], at?: number) {
    if (!editor || !added.length) return;
    const nodes = added.flatMap((file) => {
      const pendingKey = crypto.randomUUID(); files.current.set(pendingKey, file);
      const kind: AttachmentKind = file.type.startsWith("image/") ? "image" : "file";
      return [{ type: "attachment", attrs: { kind, name: file.name, pendingKey, id: null } }, { type: "text", text: " " }];
    });
    const chain = editor.chain().focus();
    (at === undefined ? chain : chain.setTextSelection(at)).insertContent(nodes).run();
    setMessage("");
  }
  placeRef.current = place;

  async function post(current: Editor) {
    const waiting = pendingAttachments(current.state);
    if (!current.getText().trim() && !waiting.length) { setMessage("Write, paste, or attach something first."); return; }
    setBusy(true); setMessage("");
    let failedUploads = 0;
    try {
      // 1. Create the post; waiting files are written as their names for now.
      const created = await api<{ id: string }>(`/tags/${tagId}/posts`, { method: "POST", ...jsonBody({ editorDocument: pendingAsText(current.getJSON()) }) });
      if (waiting.length) {
        // 2. Upload each file to the new post and put the real attachment where its placeholder is.
        let failed = 0;
        for (const { attrs } of waiting) {
          const file = attrs.pendingKey ? files.current.get(attrs.pendingKey) : undefined;
          const found = pendingAttachments(current.state).find((item) => item.attrs.pendingKey === attrs.pendingKey);
          if (!file || !found) continue;
          try {
            const saved = await upload(created.id, file, attrs.kind === "image" ? "INLINE" : "ATTACHMENT");
            const now = pendingAttachments(current.state).find((item) => item.attrs.pendingKey === attrs.pendingKey)!;
            current.view.dispatch(current.state.tr.setNodeMarkup(now.pos, undefined, { ...now.attrs, id: saved.id, pendingKey: null }));
          } catch { failed += 1; }
        }
        // 3. Save the post with everything in place (anything that failed to upload is left out).
        await api(`/tags/${tagId}/posts/${created.id}`, { method: "PATCH", ...jsonBody({ editorDocument: withoutPendingAttachments(current.getJSON()) }) });
        failedUploads = failed;
      }
      files.current.clear();
      current.commands.clearContent(true);
      setMessage(failedUploads ? `Posted, but ${failedUploads} file${failedUploads === 1 ? "" : "s"} could not be uploaded.` : "Posted at the top.");
      onPosted();
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Could not post"); }
    finally { setBusy(false); }
  }

  return <section className="tag-composer">
    <EditorContent editor={editor} className="tag-post-editor-wrap" />
    <footer><span>
      <button className="icon-button" onClick={() => fileInput.current?.click()} aria-label="Attach file"><Paperclip /></button>
      <button className="icon-button" onClick={() => imageInput.current?.click()} aria-label="Add image"><Image /></button>
      <input ref={fileInput} hidden type="file" onChange={(event) => { place(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
      <input ref={imageInput} hidden type="file" accept="image/*" onChange={(event) => { place(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
    </span><button className="primary-button" disabled={busy || !editor} onClick={() => editor && void post(editor)}><Plus /> {busy ? "Posting…" : "Add post"}</button></footer>
    {message && <div className="inline-status" role="status">{message}</div>}
  </section>;
}
