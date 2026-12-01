import { CheckCircle, Copy, SignIn, Trash } from "@phosphor-icons/react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError, jsonBody } from "../api/client";

type Provider = "ENTRA" | "GOOGLE" | "OIDC";
interface Sso {
  publicUrlConfigured: boolean; redirectUri: string | null; configured: boolean; provider: Provider | null; tenant: string; issuer: string | null; clientId: string | null;
  emailDomains: string[]; enabled: boolean; ssoOnly: boolean; autoCreateUsers: boolean; lastTest: { at: string; email: string | null } | null;
}

const PROVIDERS: Array<{ id: Provider; label: string; help: string }> = [
  { id: "ENTRA", label: "Microsoft Entra ID", help: "In the Entra admin centre, register an app (Web platform) with the redirect address below, create a client secret, and copy the Application (client) ID and Directory (tenant) ID." },
  { id: "GOOGLE", label: "Google Workspace", help: "In Google Cloud console, create an OAuth client ID (Web application) with the redirect address below. Only accounts in your Workspace domains can sign in." },
  { id: "OIDC", label: "Other (OpenID Connect)", help: "Any provider that supports OpenID Connect, such as Okta or Keycloak. Use the issuer address it publishes and register the redirect address below." },
];

/** Company single sign-on: which provider, which email domains, and whether passwords still work. */
export function SsoSettings({ onStatus, justTested }: { onStatus(text: string): void; justTested: boolean }) {
  const [sso, setSso] = useState<Sso | null>(null);
  const [provider, setProvider] = useState<Provider>("ENTRA");
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const fail = useCallback((reason: unknown, fallback: string) => onStatus(reason instanceof ApiError ? reason.message : fallback), [onStatus]);
  const load = useCallback(async () => {
    try { const next = await api<Sso>("/settings/sso"); setSso(next); setProvider(next.provider ?? "ENTRA"); setEnabled(next.enabled); }
    catch (reason) { fail(reason, "Single sign-on settings could not be loaded"); }
  }, [fail]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (justTested) onStatus("Single sign-on works: your identity provider confirmed the test sign-in."); }, [justTested, onStatus]);
  if (!sso) return null;
  if (!sso.publicUrlConfigured) return <div className="settings-card"><header><h2>Single sign-on</h2><p>Single sign-on needs the server's public address. Ask whoever runs the server to set PUBLIC_URL (for example https://nighty.bank.com), then come back here.</p></header></div>;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const secret = String(data.get("clientSecret") ?? "").trim();
    setBusy(true);
    try {
      const next = await api<Sso>("/settings/sso", { method: "PUT", ...jsonBody({
        provider, tenant: data.get("tenant") ?? undefined, issuer: data.get("issuer") ?? undefined, clientId: data.get("clientId"),
        ...(secret ? { clientSecret: secret } : {}),
        emailDomains: String(data.get("emailDomains") ?? "").split(/[\s,;]+/).filter(Boolean),
        enabled, ssoOnly: data.get("ssoOnly") === "on", autoCreateUsers: data.get("autoCreateUsers") === "on",
      }) });
      setSso({ ...next, lastTest: sso!.lastTest });
      onStatus(next.enabled ? "Single sign-on saved and turned on." : "Single sign-on saved. Test it, then turn it on.");
    } catch (reason) { fail(reason, "Single sign-on could not be saved"); }
    finally { setBusy(false); }
  }
  async function test() {
    try { const { redirectUrl } = await api<{ redirectUrl: string }>("/settings/sso/test", { method: "POST" }); window.location.assign(redirectUrl); }
    catch (reason) { fail(reason, "The test could not start"); }
  }
  async function remove() {
    if (!confirm("Remove single sign-on? Everyone signs in with their username and password again.")) return;
    try { await api("/settings/sso", { method: "DELETE" }); await load(); onStatus("Single sign-on removed."); }
    catch (reason) { fail(reason, "Single sign-on could not be removed"); }
  }
  const help = PROVIDERS.find((item) => item.id === provider)!.help;

  return <form className="settings-card sso-settings" onSubmit={(event) => void save(event)} key={`${sso.provider}-${sso.clientId}`}>
    <header><h2>Single sign-on</h2><p>Let people sign in with their company account. Multi-factor authentication and password rules then come from your identity provider.</p></header>
    <div className="settings-fields">
      <fieldset className="provider-choice"><legend>Identity provider</legend>{PROVIDERS.map((item) => <label key={item.id} className="check-row"><input type="radio" name="provider" checked={provider === item.id} onChange={() => setProvider(item.id)} />{item.label}</label>)}</fieldset>
      <p className="field-help">{help}</p>
      <label>Redirect address to register<span className="copy-field"><code>{sso.redirectUri}</code><button type="button" className="icon-button small" aria-label="Copy the redirect address" onClick={() => void navigator.clipboard?.writeText(sso.redirectUri ?? "")}><Copy /></button></span></label>
      {provider === "ENTRA" && <label>Directory (tenant) ID<input name="tenant" required defaultValue={sso.provider === "ENTRA" ? sso.tenant : ""} placeholder="72f988bf-86f1-41af-91ab-2d7cd011db47" /></label>}
      {provider === "OIDC" && <label>Issuer address<input name="issuer" type="url" required defaultValue={sso.provider === "OIDC" ? sso.issuer ?? "" : ""} placeholder="https://id.company.com/realms/staff" /></label>}
      <label>{provider === "ENTRA" ? "Application (client) ID" : "Client ID"}<input name="clientId" required defaultValue={sso.clientId ?? ""} autoComplete="off" /></label>
      <label>Client secret<input name="clientSecret" type="password" required={!sso.configured} autoComplete="new-password" placeholder={sso.configured ? "Saved — leave empty to keep it" : ""} /></label>
      <label>Email domains<input name="emailDomains" required defaultValue={sso.emailDomains.join(", ")} placeholder="bank.com, bank.om" /></label>
      <p className="field-help">People whose work email ends in one of these domains are sent to your provider. Nighty matches them to an account by email address, so add email addresses under Users.</p>
      <label className="check-row"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />Turn on single sign-on</label>
      <label className="check-row"><input type="checkbox" name="autoCreateUsers" defaultChecked={sso.autoCreateUsers} />Create an account the first time someone from these domains signs in (they start with no team)</label>
      <label className="check-row"><input type="checkbox" name="ssoOnly" defaultChecked={sso.ssoOnly} disabled={!enabled} />Only allow single sign-on; owners keep their password in case the provider is unavailable</label>
      {sso.lastTest && <div className="info-callout sso-tested"><CheckCircle aria-hidden /> Last successful test {new Date(sso.lastTest.at).toLocaleString()}{sso.lastTest.email ? ` as ${sso.lastTest.email}` : ""}.</div>}
    </div>
    <footer className="sso-actions">
      {sso.configured && <button type="button" className="secondary-button" onClick={() => void remove()}><Trash /> Remove</button>}
      {sso.configured && <button type="button" className="secondary-button" onClick={() => void test()}><SignIn /> Test sign-in</button>}
      <button className="primary-button" disabled={busy}>{busy ? "Checking the provider…" : "Save"}</button>
    </footer>
  </form>;
}
