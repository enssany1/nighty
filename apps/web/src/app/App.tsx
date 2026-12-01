import { useState } from "react";
import { Gear, Key, SignOut, UsersThree } from "@phosphor-icons/react";
import { AuthProvider, useAuth } from "../auth/AuthContext";
import { LoginPage } from "../auth/LoginPage";
import { OperationsWorkspace } from "../operations/OperationsWorkspace";
import { SettingsWorkspace } from "../settings/SettingsWorkspace";
import { PasswordChangeForm } from "../auth/PasswordChangeForm";
import { BrandingProvider, BrandMark } from "../branding/Branding";
import { ReportsWorkspace } from "../reports/ReportsWorkspace";
import "../styles/global.css";

function NoTeam({ companyAdmin, companyName, onSettings, onLogout }: { companyAdmin: boolean; companyName: string; onSettings(): void; onLogout(): void }) {
  return <main className="no-team" aria-labelledby="no-team-title"><div className="no-team-card"><UsersThree size={36} aria-hidden /><h1 id="no-team-title">You are not in a team yet</h1>
    {companyAdmin
      ? <><p>{companyName} has no team you can open. Create the first team to start handing over shifts.</p><button className="primary-button" onClick={onSettings}><Gear /> Create a team</button></>
      : <p>Ask a team lead or an administrator at {companyName} to add you to a team. You will see it here as soon as they do.</p>}
    <button className="secondary-button" onClick={onLogout}><SignOut /> Sign out</button></div></main>;
}

function PasswordChangeRequired({ companyName, onChanged, onLogout }: { companyName: string; onChanged(): void; onLogout(): void }) {
  return <main className="no-team" aria-labelledby="password-required-title"><div className="no-team-card password-required"><BrandMark size={36} /><h1 id="password-required-title"><Key aria-hidden /> Choose a new password</h1>
    <p>Your password is temporary or has expired under {companyName}'s rules. Choose a new one to continue.</p>
    <PasswordChangeForm onChanged={onChanged} submitLabel="Save and sign in again" />
    <button className="secondary-button" onClick={onLogout}><SignOut /> Sign out</button></div></main>;
}

function SignedInApp() {
  const { session, status, logout, endSession } = useAuth(); // An administrator's "Test sign-in" returns here with ?sso_test=ok; show the result in the single sign-on settings.
  const [ssoTested] = useState(() => { const params = new URLSearchParams(window.location.search); if (params.get("sso_test") !== "ok") return false; params.delete("sso_test"); window.history.replaceState(null, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`); return true; });
  const [view, setView] = useState<"operations" | "settings" | "reports">(ssoTested ? "settings" : "operations");
  if (status === "loading") return <main className="loading-screen" aria-live="polite">Opening Nighty…</main>;
  if (status === "guest" || !session) return <LoginPage />;
  if (session.mustChangePassword) return <PasswordChangeRequired companyName={session.company.name} onLogout={() => void logout()} onChanged={() => endSession("Password changed. Sign in with your new password.")} />;
  const canAdminister = session.companyAdmin || session.teamAdmin;
  if (view === "settings" && canAdminister) return <SettingsWorkspace session={session} onBack={() => setView("operations")} {...(ssoTested ? { initialSection: "sso" as const, ssoTested } : {})} />;
  if (!session.team) return <NoTeam companyAdmin={session.companyAdmin} companyName={session.company.name} onSettings={() => setView("settings")} onLogout={() => void logout()} />;
  if (view === "reports") return <ReportsWorkspace key={session.team.id} session={session} onBack={() => setView("operations")} />;
  // Keyed by team so switching teams starts the workspace fresh on that team's current day.
  return <OperationsWorkspace key={session.team.id} session={session} onSettings={() => setView("settings")} onReports={() => setView("reports")} />;
}

function BrandedApp() { const { status } = useAuth(); return <BrandingProvider signedIn={status === "authenticated"}><SignedInApp /></BrandingProvider>; }

export function App() { return <AuthProvider><BrandedApp /></AuthProvider>; }
