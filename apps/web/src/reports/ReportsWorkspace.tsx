import { ArrowLeft, ChartBar, FileXls, FilePdf, Flag, ClockCounterClockwise } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { api, appUrl, type Session } from "../api/client";

interface OpenFollowRow { id: string; team: string; text: string; raisedBy: string; raisedOn: string; raisedShift: string; raisedAt: string; daysOpen: number; handovers: number; nowIn: string; }
interface ShiftRow { team: string; date: string; shift: string; hours: string; status: string; openedAt: string; handedOverAt: string; people: string; updates: number; todosDone: number; todosTotal: number; followsRaised: number; followsCompleted: number; followsCarriedOver: number; }
interface OpenFollowsReport { title: string; scope: string; generatedAt: string; rows: OpenFollowRow[]; }
interface HandoverReport { title: string; scope: string; from: string; to: string; generatedAt: string; shifts: ShiftRow[]; entries: unknown[]; }
type Kind = "follows" | "handovers";
type Scope = "team" | "company";

const isoDay = (value: Date) => value.toISOString().slice(0, 10);
const daysAgo = (days: number) => isoDay(new Date(Date.now() - days * 86_400_000));
const message = (reason: unknown) => reason instanceof Error ? reason.message : "The report could not be loaded";

/** Open Follows and handover activity, viewable here and downloadable as Excel or PDF. */
export function ReportsWorkspace({ session, onBack }: { session: Session; onBack(): void }) {
  const [kind, setKind] = useState<Kind>("follows");
  const [scope, setScope] = useState<Scope>("team");
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(isoDay(new Date()));
  const [follows, setFollows] = useState<OpenFollowsReport | null>(null);
  const [handovers, setHandovers] = useState<HandoverReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const query = kind === "follows" ? `scope=${scope}` : `scope=${scope}&from=${from}&to=${to}`;
  const path = kind === "follows" ? "/reports/open-follows" : "/reports/handovers";

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      if (kind === "follows") setFollows(await api<OpenFollowsReport>(`${path}?${query}`));
      else setHandovers(await api<HandoverReport>(`${path}?${query}`));
    } catch (reason) { setError(message(reason)); }
    finally { setLoading(false); }
  }, [kind, path, query]);
  useEffect(() => { void load(); }, [load]);
  const download = (format: "xlsx" | "pdf") => appUrl(`/api${path}?${query}&format=${format}`);

  return <div className="reports-shell">
    <header className="reports-header">
      <button className="secondary-button" onClick={onBack}><ArrowLeft /> Back to operations</button>
      <div><div className="eyebrow">{scope === "company" ? session.company.name : session.team?.name}</div><h1><ChartBar aria-hidden /> Reports</h1></div>
    </header>
    <div className="reports-toolbar">
      <div className="tab-list" role="tablist" aria-label="Report">
        <button role="tab" aria-selected={kind === "follows"} onClick={() => setKind("follows")}><Flag /> Open Follows</button>
        <button role="tab" aria-selected={kind === "handovers"} onClick={() => setKind("handovers")}><ClockCounterClockwise /> Handover activity</button>
      </div>
      {session.companyAdmin && <label>Teams<select value={scope} onChange={(event) => setScope(event.target.value as Scope)}><option value="team">{session.team?.name ?? "This team"}</option><option value="company">All teams in {session.company.name}</option></select></label>}
      {kind === "handovers" && <><label>From<input type="date" value={from} max={to} onChange={(event) => event.target.value && setFrom(event.target.value)} /></label><label>To<input type="date" value={to} min={from} onChange={(event) => event.target.value && setTo(event.target.value)} /></label></>}
      <div className="reports-downloads">
        <a className="secondary-button" href={download("xlsx")} download><FileXls /> Excel</a>
        <a className="secondary-button" href={download("pdf")} download><FilePdf /> PDF</a>
      </div>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    <section className="reports-body" aria-busy={loading} aria-live="polite">
      {kind === "follows" && follows && <OpenFollowsTable report={follows} />}
      {kind === "handovers" && handovers && <HandoverTable report={handovers} />}
    </section>
    <p className="field-help">Excel and PDF downloads are recorded in the company's audit trail.</p>
  </div>;
}

function OpenFollowsTable({ report }: { report: OpenFollowsReport }) {
  if (!report.rows.length) return <div className="empty-state compact"><h2>No open Follows</h2><p>Every Follow in {report.scope} has been completed.</p></div>;
  const oldest = Math.max(...report.rows.map((row) => row.daysOpen));
  return <>
    <div className="report-summary"><strong>{report.rows.length}</strong> open Follow{report.rows.length === 1 ? "" : "s"} · oldest open for <strong>{oldest}</strong> day{oldest === 1 ? "" : "s"}</div>
    <div className="table-scroll"><table className="report-table">
      <thead><tr><th>Follow</th><th>Team</th><th>Raised by</th><th>Raised</th><th className="number">Days open</th><th className="number">Handovers</th><th>Now in</th></tr></thead>
      <tbody>{report.rows.map((row) => <tr key={row.id} className={row.daysOpen >= 3 ? "aging" : ""}>
        <td className="report-text">{row.text}</td><td>{row.team}</td><td>{row.raisedBy}</td><td>{row.raisedAt}<small>{row.raisedShift}</small></td>
        <td className="number">{row.daysOpen}</td><td className="number">{row.handovers}</td><td>{row.nowIn}</td></tr>)}</tbody>
    </table></div>
  </>;
}

function HandoverTable({ report }: { report: HandoverReport }) {
  if (!report.shifts.length) return <div className="empty-state compact"><h2>No shifts in this period</h2><p>Choose other dates.</p></div>;
  const handedOver = report.shifts.filter((shift) => shift.status === "Handed over").length;
  const todosDone = report.shifts.reduce((sum, shift) => sum + shift.todosDone, 0);
  const todosTotal = report.shifts.reduce((sum, shift) => sum + shift.todosTotal, 0);
  return <>
    <div className="report-summary"><strong>{handedOver}</strong> handover{handedOver === 1 ? "" : "s"} · <strong>{report.entries.length}</strong> entries · to-dos <strong>{todosDone}/{todosTotal}</strong> done</div>
    <div className="table-scroll"><table className="report-table">
      <thead><tr><th>Date</th><th>Team</th><th>Shift</th><th>Status</th><th>Handed over</th><th>On shift</th><th className="number">Updates</th><th className="number">To-dos</th><th className="number">Follows raised</th><th className="number">Completed</th><th className="number">Carried over</th></tr></thead>
      <tbody>{report.shifts.map((shift) => <tr key={`${shift.team}-${shift.date}-${shift.shift}`}>
        <td>{shift.date}</td><td>{shift.team}</td><td>{shift.shift}<small>{shift.hours}</small></td><td>{shift.status}</td><td>{shift.handedOverAt}</td><td>{shift.people}</td>
        <td className="number">{shift.updates}</td><td className="number">{shift.todosTotal ? `${shift.todosDone}/${shift.todosTotal}` : "–"}</td>
        <td className="number">{shift.followsRaised}</td><td className="number">{shift.followsCompleted}</td><td className="number">{shift.followsCarriedOver}</td></tr>)}</tbody>
    </table></div>
  </>;
}
