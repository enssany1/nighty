import { ArrowRight, Plus, Trash, UsersThree } from "@phosphor-icons/react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, jsonBody, teamRoleLabel, type Session, type TeamRole } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { TeamNotifications } from "./TeamNotifications";

interface TeamSummary {
  id: string; name: string; timezone: string; dayRollover: "AUTOMATIC" | "MANUAL";
  memberCount: number; leads: string[]; openFollows: number;
  shifts: Array<{ id: string; name: string; startMinute: number; endMinute: number }>;
  activeShift: { name: string; startMinute: number; endMinute: number } | null;
  myRole: TeamRole | null; canManage: boolean;
}
interface Member { userId: string; username: string; displayName: string; status: "ACTIVE" | "DISABLED"; teamRole: TeamRole; }
interface Candidate { id: string; username: string; displayName: string; }

const time = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const message = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;
const roles: TeamRole[] = ["LEAD", "MEMBER", "VIEWER"];
const roleHelp: Record<TeamRole, string> = {
  LEAD: "Runs the team: shifts, Tags, members and team settings.",
  MEMBER: "Writes on the canvas during their assigned shifts.",
  VIEWER: "Reads the canvas and Tags but cannot write.",
};
function timezones(): string[] {
  try { return (Intl as unknown as { supportedValuesOf?(key: string): string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { return []; }
}

/** Company administrators: every team in the company, and a form to start a new one. */
export function TeamsDirectory({ session, onStatus, onOpenTeam }: { session: Session; onStatus(text: string): void; onOpenTeam(): void }) {
  const { switchTeam, refresh } = useAuth();
  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => api<TeamSummary[]>("/teams").then(setTeams).catch((reason) => onStatus(message(reason, "Teams could not be loaded"))), [onStatus]);
  useEffect(() => { void load(); }, [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      const team = await api<{ id: string; name: string }>("/teams", { method: "POST", ...jsonBody({ name: data.get("name"), timezone: data.get("timezone"), template: data.get("template") }) });
      setCreating(false); await refresh(); await load();
      onStatus(`${team.name} is ready, with today's operational day open. You are its lead; add members next.`);
    } catch (reason) { onStatus(message(reason, "Team could not be created")); }
  }
  async function open(team: TeamSummary) {
    try { if (team.id !== session.team?.id) await switchTeam(team.id); onOpenTeam(); }
    catch (reason) { onStatus(message(reason, "Could not open the team")); }
  }

  return <section className="teams-directory">
    <header className="split-heading"><div><h2>Teams in {session.company.name}</h2><p>Each team has its own shifts, canvas, Tags and handovers. People can belong to several teams.</p></div>
      <button className="primary-button" onClick={() => setCreating((value) => !value)}><Plus /> New team</button></header>
    {creating && <form className="inspector-form team-create" onSubmit={(event) => void create(event)}>
      <h2>New team</h2>
      <label>Team name<input name="name" required maxLength={80} placeholder="e.g. Card Operations" autoFocus /></label>
      <label>Time zone<input name="timezone" list="nighty-timezones" defaultValue={session.team?.timezone ?? "Asia/Muscat"} required /></label>
      <fieldset><legend>Starting shifts</legend>
        <label className="check-row"><input type="radio" name="template" value="THREE_SHIFTS" defaultChecked />Three shifts · Morning 07:00, Evening 15:00, Night 23:00</label>
        <label className="check-row"><input type="radio" name="template" value="TWO_SHIFTS" />Two shifts · Day 07:00, Night 19:00</label>
        {session.team && <label className="check-row"><input type="radio" name="template" value="COPY_ACTIVE" />Copy the shifts of {session.team.name}</label>}
      </fieldset>
      <div className="info-callout">You become the team's lead. You can change shifts, members and roles at any time.</div>
      <button className="primary-button">Create team</button>
    </form>}
    <div className="team-cards">{teams.map((team) => <article key={team.id} className={`team-card${team.id === session.team?.id ? " current" : ""}`}>
      <header><UsersThree aria-hidden /><div><h3>{team.name}</h3><small>{team.timezone} · {team.dayRollover === "AUTOMATIC" ? "Day opens automatically" : "Day opens at Handover"}</small></div>{team.id === session.team?.id && <span className="status-pill active">Current</span>}</header>
      <dl>
        <div><dt>Now</dt><dd>{team.activeShift ? `${team.activeShift.name} · ${time(team.activeShift.startMinute)}–${time(team.activeShift.endMinute)}` : "No active shift"}</dd></div>
        <div><dt>Members</dt><dd>{team.memberCount}</dd></div>
        <div><dt>Open Follows</dt><dd>{team.openFollows}</dd></div>
        <div><dt>Leads</dt><dd>{team.leads.length ? team.leads.join(", ") : "No lead yet"}</dd></div>
      </dl>
      <button className="secondary-button" onClick={() => void open(team)}>{team.id === session.team?.id ? "Manage team" : "Open and manage"} <ArrowRight /></button>
    </article>)}
    {teams.length === 0 && <div className="empty-state compact"><h2>No teams yet</h2><p>Create the first team to start handing over shifts.</p></div>}</div>
    <datalist id="nighty-timezones">{timezones().map((zone) => <option key={zone} value={zone} />)}</datalist>
  </section>;
}

/** The active team: its name, time zone and day rollover, and who is in it with which role. */
export function TeamSettings({ session, onStatus }: { session: Session; onStatus(text: string): void }) {
  const { refresh } = useAuth();
  const team = session.team;
  const [summary, setSummary] = useState<TeamSummary | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const load = useCallback(async () => {
    if (!team) return;
    try {
      const [all, people, available] = await Promise.all([api<TeamSummary[]>("/teams"), api<Member[]>(`/teams/${team.id}/members`), api<Candidate[]>(`/teams/${team.id}/candidates`)]);
      setSummary(all.find((item) => item.id === team.id) ?? null); setMembers(people); setCandidates(available);
    } catch (reason) { onStatus(message(reason, "Team could not be loaded")); }
  }, [team, onStatus]);
  useEffect(() => { void load(); }, [load]);
  if (!team) return <div className="empty-state compact"><h2>No team selected</h2><p>Open a team from Teams first.</p></div>;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      await api(`/teams/${team!.id}`, { method: "PATCH", ...jsonBody({ name: data.get("name"), timezone: data.get("timezone"), dayRollover: data.get("dayRollover") }) });
      await refresh(); await load(); onStatus("Team settings saved.");
    } catch (reason) { onStatus(message(reason, "Team settings could not be saved")); }
  }
  async function setRole(userId: string, role: TeamRole) {
    try { await api(`/teams/${team!.id}/members/${userId}`, { method: "PUT", ...jsonBody({ role }) }); if (userId === session.userId) await refresh(); await load(); onStatus("Role updated."); }
    catch (reason) { onStatus(message(reason, "Role could not be changed")); }
  }
  async function remove(member: Member) {
    if (!confirm(`Remove ${member.displayName} from ${team!.name}? Their shift assignments in this team are removed too; their past entries stay.`)) return;
    try { await api(`/teams/${team!.id}/members/${member.userId}`, { method: "DELETE" }); if (member.userId === session.userId) await refresh(); await load(); onStatus(`${member.displayName} removed from ${team!.name}.`); }
    catch (reason) { onStatus(message(reason, "Member could not be removed")); }
  }
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget; const data = new FormData(form);
    const userId = String(data.get("userId") ?? "");
    if (!userId) return;
    await setRole(userId, data.get("role") as TeamRole);
    form.reset();
  }

  return <section className="team-settings">
    <form className="inspector-form" onSubmit={(event) => void save(event)} key={`${team.id}-${summary?.dayRollover ?? ""}`}>
      <h2>{team.name}</h2>
      <label>Team name<input name="name" defaultValue={team.name} required maxLength={80} /></label>
      <label>Time zone<input name="timezone" list="nighty-team-timezones" defaultValue={team.timezone} required /></label>
      <label>New operational day<select name="dayRollover" defaultValue={summary?.dayRollover ?? "AUTOMATIC"}><option value="AUTOMATIC">Opens automatically at the first shift's start</option><option value="MANUAL">Opens only at Handover</option></select></label>
      <button className="primary-button">Save team</button>
      <datalist id="nighty-team-timezones">{timezones().map((zone) => <option key={zone} value={zone} />)}</datalist>
    </form>
    <div className="members-panel">
      <header className="split-heading"><div><h2>Members &amp; roles</h2><p>Roles apply to this team only. Assign shifts to people under Users.</p></div></header>
      <table><thead><tr><th>Person</th><th>Team role</th><th><span className="visually-hidden">Actions</span></th></tr></thead><tbody>
        {members.map((member) => <tr key={member.userId}>
          <td><strong>{member.displayName}</strong><small>@{member.username}{member.status === "DISABLED" ? " · disabled" : ""}</small></td>
          <td><select aria-label={`Team role for ${member.displayName}`} value={member.teamRole} onChange={(event) => void setRole(member.userId, event.target.value as TeamRole)}>{roles.map((role) => <option key={role} value={role}>{teamRoleLabel[role]}</option>)}</select></td>
          <td><button className="icon-button small" onClick={() => void remove(member)} aria-label={`Remove ${member.displayName} from ${team.name}`}><Trash /></button></td>
        </tr>)}
        {members.length === 0 && <tr><td colSpan={3}>No members yet.</td></tr>}
      </tbody></table>
      <form className="add-member" onSubmit={(event) => void add(event)}>
        <label>Add a person<select name="userId" defaultValue="" required><option value="" disabled>{candidates.length ? "Choose someone in the company" : "Everyone is already in this team"}</option>{candidates.map((person) => <option key={person.id} value={person.id}>{person.displayName} (@{person.username})</option>)}</select></label>
        <label>As<select name="role" defaultValue="MEMBER">{roles.map((role) => <option key={role} value={role}>{teamRoleLabel[role]}</option>)}</select></label>
        <button className="primary-button" disabled={!candidates.length}><Plus /> Add</button>
      </form>
      <ul className="role-help">{roles.map((role) => <li key={role}><strong>{teamRoleLabel[role]}</strong> {roleHelp[role]}</li>)}</ul>
    </div>
    <TeamNotifications teamId={team.id} teamName={team.name} timezone={team.timezone} onStatus={onStatus} />
  </section>;
}
