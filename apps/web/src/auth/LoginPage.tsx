import { Eye, EyeSlash, Key, SignIn } from "@phosphor-icons/react";
import { useEffect, useState, type FormEvent } from "react";
import { BrandMark, useBranding } from "../branding/Branding";
import { api, ApiError, jsonBody } from "../api/client";
import { useAuth } from "./AuthContext";

/** What each single sign-on failure code means. Only codes travel in the address, never free text. */
export const SSO_ERRORS: Record<string, string> = {
  expired: "That sign-in link expired or was already used. Start single sign-on again.",
  provider: "Your identity provider did not complete the sign-in.",
  invalid: "Your identity provider's answer could not be verified. Try again, or ask your administrator to check the connection.",
  disabled: "Single sign-on is turned off for your company. Sign in with your username and password.",
  suspended: "Your company's access is suspended. Contact your administrator.",
  "no-email": "Your identity provider did not share your email address. Ask your administrator.",
  unverified: "Your email address is not verified with your identity provider.",
  domain: "Sign in with your company work account.",
  unknown: "There is no Nighty account for your work email yet. Ask your administrator to add you.",
  "disabled-user": "Your Nighty account is disabled. Ask your administrator.",
  taken: "Your work email already belongs to an account in another company.",
  username: "Your account could not be created automatically. Ask your administrator to add you.",
};

/** Reads and removes a single sign-on result from the address bar, so a reload does not show it again. */
function takeSsoError() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("sso_error");
  if (!code) return "";
  params.delete("sso_error");
  window.history.replaceState(null, "", `${window.location.pathname}${params.size ? `?${params}` : ""}${window.location.hash}`);
  return SSO_ERRORS[code] ?? SSO_ERRORS.invalid!;
}

export function LoginPage() {
  const { login, notice } = useAuth();
  const { branding } = useBranding();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => takeSsoError());
  const [ssoAvailable, setSsoAvailable] = useState(false);
  const [mode, setMode] = useState<"password" | "sso">("password");

  useEffect(() => { api<{ available: boolean }>("/auth/sso/available").then((value) => setSsoAvailable(value.available)).catch(() => setSsoAvailable(false)); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget); setBusy(true); setError("");
    try { await login(String(data.get("username") ?? ""), String(data.get("password") ?? "")); }
    catch (reason) { setError(reason instanceof ApiError ? reason.message : "Unable to sign in"); }
    finally { setBusy(false); }
  }
  async function startSso(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget); setBusy(true); setError("");
    try {
      const { redirectUrl } = await api<{ redirectUrl: string }>("/auth/sso/start", { method: "POST", ...jsonBody({ email: data.get("email") }) });
      window.location.assign(redirectUrl);
    } catch (reason) { setError(reason instanceof ApiError ? reason.message : "Single sign-on could not start"); setBusy(false); }
  }

  return <main className="login-page">
    <section className="login-brand" aria-label={branding ? branding.companyName : "Nighty"}><BrandMark size={64} />{branding ? <><strong>{branding.companyName}</strong><span>Nighty · Shift Operations Handover</span></> : <><strong>Nighty</strong><span>Shift Operations Handover</span></>}</section>
    <section className="login-panel" aria-labelledby="login-title">
      <div className="eyebrow">Secure workspace</div><h1 id="login-title">Welcome back</h1><p>Sign in to view your current operational day and handover duties.</p>
      {notice && <div className="notice" role="status">{notice}</div>}{error && <div className="form-error" role="alert">{error}</div>}
      {mode === "password"
        ? <form onSubmit={submit}><label htmlFor="username">Username</label><input id="username" name="username" autoComplete="username" required autoFocus /><label htmlFor="password">Password</label><div className="password-field"><input id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required /><button type="button" className="icon-button" onClick={() => setShow((value) => !value)} aria-label={show ? "Hide password" : "Show password"}>{show ? <EyeSlash aria-hidden="true" /> : <Eye aria-hidden="true" />}</button></div><button className="primary-button wide" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button></form>
        : <form onSubmit={startSso}><label htmlFor="sso-email">Work email</label><input id="sso-email" name="email" type="email" autoComplete="email" required autoFocus placeholder="name@company.com" /><button className="primary-button wide" disabled={busy}><SignIn aria-hidden /> {busy ? "Opening your company's sign-in…" : "Continue"}</button></form>}
      {ssoAvailable && <div className="login-switch"><span>or</span>{mode === "password"
        ? <button type="button" className="secondary-button wide" onClick={() => { setMode("sso"); setError(""); }}><SignIn aria-hidden /> Sign in with single sign-on</button>
        : <button type="button" className="secondary-button wide" onClick={() => { setMode("password"); setError(""); }}><Key aria-hidden /> Sign in with username and password</button>}</div>}
      <small>Sessions close automatically after 30 minutes of inactivity.</small>
    </section>
  </main>;
}
