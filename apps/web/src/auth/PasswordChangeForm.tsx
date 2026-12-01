import { Check, Circle } from "@phosphor-icons/react";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, jsonBody } from "../api/client";

export interface PasswordRules { minLength: number; requireMix: boolean; historyCount: number; maxAgeDays: number; expiresAt: string | null; }

/** The checks the browser can make before sending; the server applies the same rules and also checks reuse. */
export function ruleChecks(password: string, rules: PasswordRules) {
  const checks = [{ label: `At least ${rules.minLength} characters`, met: [...password].length >= rules.minLength }];
  if (rules.requireMix) checks.push(
    { label: "A lowercase and an uppercase letter", met: /\p{Ll}/u.test(password) && /\p{Lu}/u.test(password) },
    { label: "A digit", met: /\p{Nd}/u.test(password) },
    { label: "A symbol", met: /[^\p{L}\p{Nd}\s]/u.test(password) },
  );
  return checks;
}

/** Change-password form that shows the company's rules and the server's reasons when a password is refused. */
export function PasswordChangeForm({ onChanged, submitLabel = "Change password" }: { onChanged(): void; submitLabel?: string }) {
  const [rules, setRules] = useState<PasswordRules | null>(null);
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<PasswordRules>("/auth/password-rules").then(setRules).catch(() => setRules(null)); }, []);
  const checks = rules ? ruleChecks(next, rules) : [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError("");
    if (checks.some((check) => !check.met)) { setError("The new password does not meet your company's rules yet."); return; }
    if (next !== data.get("confirmPassword")) { setError("The new passwords do not match."); return; }
    setBusy(true);
    try { await api<void>("/auth/change-password", { method: "POST", ...jsonBody({ currentPassword: data.get("currentPassword"), newPassword: next }) }); onChanged(); }
    catch (reason) { setError(reason instanceof ApiError ? reason.message : "Password could not be changed"); }
    finally { setBusy(false); }
  }

  return <form className="panel-form password-change" onSubmit={(event) => void submit(event)}>
    {error && <div className="form-error" role="alert">{error}</div>}
    <label htmlFor="current-password">Current password</label>
    <input id="current-password" name="currentPassword" type="password" autoComplete="current-password" required />
    <label htmlFor="new-password">New password</label>
    <input id="new-password" name="newPassword" type="password" autoComplete="new-password" required value={next} onChange={(event) => setNext(event.target.value)} aria-describedby="password-rules" />
    <ul id="password-rules" className="password-rules" aria-label="Password rules">
      {checks.map((check) => <li key={check.label} className={check.met ? "met" : ""}>{check.met ? <Check aria-hidden /> : <Circle aria-hidden />}<span>{check.label}</span><span className="visually-hidden">{check.met ? " (met)" : " (not met yet)"}</span></li>)}
      {rules && <li className="rule-note">Must not contain your username or name{rules.historyCount ? `, or repeat your last ${rules.historyCount} passwords` : ""}.</li>}
    </ul>
    <label htmlFor="confirm-password">Confirm new password</label>
    <input id="confirm-password" name="confirmPassword" type="password" autoComplete="new-password" required />
    <button className="primary-button" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
  </form>;
}
