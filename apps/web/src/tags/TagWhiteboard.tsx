import { Lock, File, PencilSimple } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { api, appUrl, jsonBody } from "../api/client";
import { placedAttachmentIds, RichText } from "../editor/RichText";
import { TagPostComposer } from "./TagPostComposer";
import { documentFor, type Attachment, type Tag } from "../operations/types";

interface TagPost { id: string; plainText: string; editorDocument?: unknown; createdAt: string; author?: { displayName: string }; attachments: Attachment[]; }

export function TagWhiteboard({ tag, canManage, readOnly = false, onRenamed }: { tag: Tag; canManage: boolean; readOnly?: boolean; onRenamed(): void }) {
  const [posts, setPosts] = useState<TagPost[]>([]); const [editing, setEditing] = useState(false); const [name, setName] = useState(tag.name); const [message, setMessage] = useState("");
  const load = useCallback(() => api<TagPost[]>(`/tags/${tag.id}/posts`).then(setPosts).catch((reason) => setMessage(reason instanceof Error ? reason.message : "Could not load Tag")), [tag.id]);
  useEffect(() => { setName(tag.name); setEditing(false); load(); }, [load, tag.name]);
  async function saveName() { await api(`/tags/${tag.id}`, { method: "PATCH", ...jsonBody({ name }) }); setEditing(false); onRenamed(); }
  return <main className="tag-whiteboard"><header className="tag-heading"><div className="tag-title"># {editing ? <input aria-label="Tag name" value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => event.key === "Enter" && void saveName()} /> : <h1>{tag.name}</h1>}{canManage && <button className="icon-button" onClick={() => editing ? void saveName() : setEditing(true)} aria-label={editing ? "Save Tag name" : "Edit Tag name"}><PencilSimple /></button>}</div><p>Shared whiteboard · newest posts appear first</p></header>{readOnly ? <div className="read-only-note"><Lock /> You are a viewer in this team: you can read this whiteboard but not post</div> : <TagPostComposer key={tag.id} tagId={tag.id} tagName={tag.name} onPosted={() => void load()} />}<section className="tag-posts" aria-live="polite">{posts.map((item) => <article key={item.id}><header><strong>{item.author?.displayName ?? "Team member"}</strong><time>{new Date(item.createdAt).toLocaleString()}</time></header>{item.editorDocument ? <RichText document={item.editorDocument} fallback={item.plainText} /> : <p>{item.plainText}</p>}{(() => { const placed = placedAttachmentIds(item.editorDocument); const listed = item.attachments.filter((attachment) => !placed.has(attachment.id.toLowerCase())); return <>{listed.filter((attachment) => attachment.disposition === "INLINE").map((attachment) => <img key={attachment.id} src={appUrl(attachment.downloadUrl)} alt={attachment.originalName} />)}{listed.filter((attachment) => attachment.disposition === "ATTACHMENT").map((attachment) => <a key={attachment.id} href={appUrl(attachment.downloadUrl)} download><File /> {attachment.originalName}</a>)}</>; })()}</article>)}{posts.length === 0 && <div className="empty-state compact"><h2>This whiteboard is empty</h2><p>The first post will appear here.</p></div>}</section></main>;
}
