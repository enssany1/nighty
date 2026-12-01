import { BellRinging, EnvelopeSimple, MicrosoftTeamsLogo, PaperPlaneTilt, Trash } from "@phosphor-icons/react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError, jsonBody } from "../api/client";

interface Settings {
  emailConfigured: boolean; teamsWebhook: string | null; teamsOnHandover: boolean; emailIncomingShift: boolean; emailLeads: boolean;
  digestEnabled: boolean; digestHour: number; digestMinDays: number; membersWithoutEmail: number;
}
interface LogRow { id: string; event: string; channel: "EMAIL" | "TEAMS"; recipient: string; subject: string; status: "PENDING" | "SENT" | "FAILED"; attempts: number; lastError: string | null; createdAt: string; sentAt: string | null; }

const EVENT_LABEL: Record<string, string> = { HANDOVER: "Handover summary", FOLLOW_DIGEST: "Old Follows reminder", TEST: "Test" };
const STATUS_LABEL: Record<LogRow["status"], string> = { PENDING: "Waiting", SENT: "Sent", FAILED: "Failed" };

/** Where a team's handover summaries and Follow reminders go: a Teams channel and people's email. */
export function TeamNotifications({ teamId, teamName, timezone, onStatus }: { teamId: string; teamName: string; timezone: string; onStatus(text: string): void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [log, setLog] = useState<LogRow[]>([]);
  const [busy, setBusy] = useState(false);
  const base = `/teams/${teamId}/notifications`;
  const fail = useCallback((reason: unknown, fallback: string) => onStatus(reason instanceof ApiError ? reason.message : fallback), [onStatus]);
  const load = useCallback(async () => {
    try { const [next, rows] = await Promise.all([api<Settings>(base), api<LogRow[]>(`${base}/log`)]); setSettings(next); setLog(rows); }
    catch (reason) { fail(reason, "Notification settings could not be loaded"); }
  }, [base, fail]);
  useEffect(() => { void load(); }, [load]);
  if (!settings) return null;

  async function change(patch: Partial<Settings>) {
    const previous = settings;
    setSettings((current) => current && { ...current, ...patch }); // show the change at once; undo it if saving fails
    try { setSettings(await api<Settings>(base, { method: "PUT", ...jsonBody(patch) })); onStatus("Notification settings saved."); }
    catch (reason) { setSettings(previous); fail(reason, "Notification settings could not be saved"); }
  }
  async function saveWebhook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const url = String(new FormData(form).get("url") ?? "");
    try { setSettings(await api<Settings>(`${base}/teams-webhook`, { method: "PUT", ...jsonBody({ url }) })); form.reset(); onStatus("Microsoft Teams channel connected. Send a test to check it."); }
    catch (reason) { fail(reason, "The webhook could not be saved"); }
  }
  async function removeWebhook() {
    if (!confirm(`Stop posting ${teamName}'s handovers to Microsoft Teams?`)) return;
    try { setSettings(await api<Settings>(`${base}/teams-webhook`, { method: "DELETE" })); onStatus("Microsoft Teams channel disconnected."); }
    catch (reason) { fail(reason, "The webhook could not be removed"); }
  }
  async function test() {
    setBusy(true);
    try {
      const rows = await api<LogRow[]>(`${base}/test`, { method: "POST" });
      setLog(rows);
      const tests = rows.filter((row) => row.event === "TEST").slice(0, 2);
      onStatus(tests.every((row) => row.status === "SENT") ? "Test sent. Check the channel and your inbox." : `Test not delivered yet: ${tests.find((row) => row.lastError)?.lastError ?? "it will be retried"}`);
    } catch (reason) { fail(reason, "The test could not be sent"); }
    finally { setBusy(false); }
  }

  return <section className="team-notifications" aria-labelledby="notifications-title">
    <header className="split-heading"><div><h2 id="notifications-title"><BellRinging aria-hidden /> Notifications</h2><p>Send each handover summary, and a daily reminder of Follows left open, to a Microsoft Teams channel and by email.</p></div>
      <button className="secondary-button" onClick={() => void test()} disabled={busy}><PaperPlaneTilt /> Send a test</button></header>

    <div className="notification-grid">
      <div className="notification-card">
        <h3><MicrosoftTeamsLogo aria-hidden /> Microsoft Teams</h3>
        {settings.teamsWebhook
          ? <div className="webhook-saved"><span>Connected to <code>{settings.teamsWebhook}</code></span><button className="icon-button small" onClick={() => void removeWebhook()} aria-label="Disconnect Microsoft Teams"><Trash /></button></div>
          : <form className="webhook-form" onSubmit={(event) => void saveWebhook(event)}>
            <label>Channel webhook address<input name="url" type="url" required placeholder="https://…logic.azure.com/workflows/…" autoComplete="off" /></label>
            <p className="field-help">In the Teams channel, choose Workflows → "Post to a channel when a webhook request is received", then paste the address it gives you. It is stored encrypted.</p>
            <button className="primary-button">Connect</button>
          </form>}
        <label className="check-row"><input type="checkbox" checked={settings.teamsOnHandover} disabled={!settings.teamsWebhook} onChange={(event) => void change({ teamsOnHandover: event.target.checked })} />Post a summary at every Handover</label>
      </div>

      <div className="notification-card">
        <h3><EnvelopeSimple aria-hidden /> Email</h3>
        {!settings.emailConfigured && <div className="info-callout">Email is not set up on this server yet. Your IT team adds the mail server (SMTP) settings.</div>}
        <label className="check-row"><input type="checkbox" checked={settings.emailIncomingShift} disabled={!settings.emailConfigured} onChange={(event) => void change({ emailIncomingShift: event.target.checked })} />Email the summary to the people starting the next shift</label>
        <label className="check-row"><input type="checkbox" checked={settings.emailLeads} disabled={!settings.emailConfigured} onChange={(event) => void change({ emailLeads: event.target.checked })} />Email the summary to the team's leads</label>
        {settings.membersWithoutEmail > 0 && <p className="field-help">{settings.membersWithoutEmail} member{settings.membersWithoutEmail === 1 ? " has" : "s have"} no email address yet and will not receive emails. Add addresses under Users, or ask people to add theirs in their profile.</p>}
      </div>

      <div className="notification-card">
        <h3><BellRinging aria-hidden /> Daily reminder of old Follows</h3>
        <label className="check-row"><input type="checkbox" checked={settings.digestEnabled} onChange={(event) => void change({ digestEnabled: event.target.checked })} />Remind the channel and the leads about Follows left open</label>
        <div className="inline-fields">
          <label>Open for at least<select value={settings.digestMinDays} disabled={!settings.digestEnabled} onChange={(event) => void change({ digestMinDays: Number(event.target.value) })}>{[1, 2, 3, 5, 7, 14].map((days) => <option key={days} value={days}>{days} day{days === 1 ? "" : "s"}</option>)}</select></label>
          <label>At<select value={settings.digestHour} disabled={!settings.digestEnabled} onChange={(event) => void change({ digestHour: Number(event.target.value) })}>{Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{String(hour).padStart(2, "0")}:00</option>)}</select></label>
        </div>
        <p className="field-help">Times are in the team's time zone, {timezone}. Nothing is sent on days without old Follows.</p>
      </div>
    </div>

    <div className="delivery-log">
      <h3>Recent deliveries</h3>
      {log.length === 0 ? <p className="field-help">Nothing sent yet.</p> : <div className="table-scroll"><table>
        <thead><tr><th>When</th><th>Message</th><th>To</th><th>Status</th></tr></thead>
        <tbody>{log.slice(0, 15).map((row) => <tr key={row.id}>
          <td>{new Date(row.createdAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</td>
          <td>{EVENT_LABEL[row.event] ?? row.event}</td>
          <td>{row.channel === "TEAMS" ? "Teams channel" : row.recipient}</td>
          <td><span className={`status-pill delivery-${row.status.toLowerCase()}`} title={row.lastError ?? undefined}>{STATUS_LABEL[row.status]}{row.status !== "SENT" && row.attempts > 0 ? ` · ${row.attempts} attempt${row.attempts === 1 ? "" : "s"}` : ""}</span>{row.lastError && row.status !== "SENT" && <small className="delivery-error">{row.lastError}</small>}</td>
        </tr>)}</tbody>
      </table></div>}
    </div>
  </section>;
}
