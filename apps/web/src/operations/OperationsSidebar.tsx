import { ChartBar, MagnifyingGlass, Plus, SidebarSimple, SignOut, UserCircle } from "@phosphor-icons/react";
import { useState, type FormEvent, type Ref } from "react";
import { CompactCalendar } from "../components/CompactCalendar";
import { sessionRoleLabel, type Session } from "../api/client";
import { TeamSwitcher } from "./TeamSwitcher";
import type { Tag } from "./types";

function NewTagForm({ onAdd, onDone }: { onAdd(name: string): Promise<string | null>; onDone(): void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!name) return;
    setBusy(true);
    const problem = await onAdd(name);
    setBusy(false);
    if (problem) setError(problem); else onDone();
  }
  return <form className="new-tag-form" onSubmit={(event) => void submit(event)} onKeyDown={(event) => { if (event.key === "Escape") onDone(); }}>
    <label className="visually-hidden" htmlFor="new-tag-name">New Tag name</label>
    <input id="new-tag-name" name="name" placeholder="e.g. Network issues" maxLength={120} autoFocus required aria-describedby={error ? "new-tag-error" : undefined} />
    <div className="new-tag-actions"><button className="primary-button" disabled={busy}>Add</button><button type="button" className="secondary-button" onClick={onDone}>Cancel</button></div>
    {error && <small id="new-tag-error" className="new-tag-error" role="alert">{error}</small>}
  </form>;
}

export function OperationsSidebar({ session, selectedDate, tags, activeTagId, closeLabel, modal = false, sidebarRef, onClose, onDate, onSearch, onReports, onTag, onAddTag, onProfile, onLogout }: { session: Session; selectedDate: string; tags: Tag[]; activeTagId: string | null; closeLabel: string; modal?: boolean; sidebarRef?: Ref<HTMLElement>; onClose(): void; onDate(value: string): void; onSearch(): void; onReports(): void; onTag(id: string | null): void; onAddTag(name: string): Promise<string | null>; onProfile(): void; onLogout(): void; }) {
  const [adding, setAdding] = useState(false);
  return <aside ref={sidebarRef} id="operations-sidebar" className="operations-sidebar full" role={modal ? "dialog" : undefined} aria-modal={modal || undefined} aria-label={modal ? "Left menu" : "Operations navigation"}><header className="wordmark"><div><strong>Nighty</strong><span>Shift Operations Handover</span></div><button className="icon-button sidebar-close" onClick={onClose} aria-label={closeLabel}><SidebarSimple /></button></header><TeamSwitcher session={session} /><button className="search-launch" onClick={onSearch}><MagnifyingGlass /><span>Search</span><kbd>Ctrl K</kbd></button><button className="reports-launch" onClick={onReports}><ChartBar /><span>Reports</span></button><CompactCalendar selected={selectedDate} onSelect={onDate} /><section className="tag-list"><header><strong>Tags</strong>{session.teamAdmin && <button className="icon-button small" onClick={() => setAdding((value) => !value)} aria-label="Add Tag" aria-expanded={adding}><Plus /></button>}</header>{adding && <NewTagForm onAdd={onAddTag} onDone={() => setAdding(false)} />}<button className={!activeTagId ? "active" : ""} onClick={() => onTag(null)}># daily canvas</button>{tags.filter((tag) => tag.status !== "ARCHIVED" && !tag.archived).map((tag) => <button key={tag.id} className={activeTagId === tag.id ? "active" : ""} onClick={() => onTag(tag.id)}><span># {tag.name}</span><small>{tag._count?.posts ?? 0}</small></button>)}</section><div className="sidebar-account"><button onClick={onProfile}><UserCircle size={24} /><span><strong>{session.displayName}</strong><small>{sessionRoleLabel(session)}</small></span></button><button className="icon-button" onClick={onLogout} aria-label="Sign out"><SignOut /></button></div></aside>;
}
