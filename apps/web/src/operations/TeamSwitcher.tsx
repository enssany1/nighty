import { CaretUpDown, Check } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { teamRoleLabel, type Session } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useBranding } from "../branding/Branding";

/** Shows the company and active team; when the person can open more than one team, lets them switch. */
export function TeamSwitcher({ session }: { session: Session }) {
  const { switchTeam } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const many = session.teams.length > 1;
  const { logoUrl } = useBranding();

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", escape); };
  }, [open]);

  async function choose(teamId: string) {
    if (teamId === session.team?.id) { setOpen(false); return; }
    setBusy(true); setError("");
    try { await switchTeam(teamId); setOpen(false); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not switch team"); }
    finally { setBusy(false); }
  }

  const label = <span className="team-switcher-identity">{logoUrl && <img className="team-switcher-logo" src={logoUrl} alt="" />}<span className="team-switcher-label"><small>{session.company.name}</small><strong>{session.team?.name ?? "No team"}</strong></span></span>;
  if (!many) return <div className="team-switcher single" ref={root}>{label}</div>;
  return <div className="team-switcher" ref={root}>
    <button className="team-switcher-button" onClick={() => setOpen((value) => !value)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Team: ${session.team?.name ?? "none"}. Switch team`} disabled={busy}>{label}<CaretUpDown aria-hidden /></button>
    {open && <ul className="team-switcher-menu" role="listbox" aria-label="Teams">
      {session.teams.map((team) => <li key={team.id}><button role="option" aria-selected={team.id === session.team?.id} onClick={() => void choose(team.id)}>
        <span><strong>{team.name}</strong><small>{team.role ? teamRoleLabel[team.role] : "Company administrator"} · {team.timezone}</small></span>
        {team.id === session.team?.id && <Check aria-hidden />}
      </button></li>)}
    </ul>}
    {error && <div className="inline-status" role="alert">{error}</div>}
  </div>;
}
