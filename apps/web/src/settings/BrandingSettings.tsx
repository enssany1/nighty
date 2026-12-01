import { ImageSquare, Trash, UploadSimple } from "@phosphor-icons/react";
import { useRef, useState, type FormEvent } from "react";
import { api, ApiError, jsonBody } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { BrandMark, useBranding, type Branding } from "../branding/Branding";

/** Accent colours that all keep white button text readable (contrast of at least 4.5:1). */
export const ACCENT_PRESETS = [
  { name: "Nighty green", value: "#1f7443" }, { name: "Navy", value: "#1f4e8c" }, { name: "Teal", value: "#0f6b6b" },
  { name: "Plum", value: "#6b2f6f" }, { name: "Maroon", value: "#8a2432" }, { name: "Bronze", value: "#7a4b12" }, { name: "Slate", value: "#3d4a5c" },
];

function contrastWithWhite(hex: string) {
  const channel = (index: number) => { const value = parseInt(hex.slice(index, index + 2), 16) / 255; return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; };
  return 1.05 / (0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) + 0.05);
}

export function BrandingSettings({ onStatus }: { onStatus(text: string): void }) {
  const { branding, reload } = useBranding();
  const { refresh } = useAuth();
  const [accent, setAccent] = useState(branding?.accentColor ?? "#1f7443");
  const fileRef = useRef<HTMLInputElement>(null);
  const readable = /^#[0-9a-f]{6}$/i.test(accent) && contrastWithWhite(accent.toLowerCase()) >= 4.5;
  const fail = (reason: unknown, fallback: string) => onStatus(reason instanceof ApiError ? reason.message : fallback);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      await api<Branding>("/branding", { method: "PUT", ...jsonBody({ companyName: data.get("companyName"), accentColor: accent.toLowerCase() === "#1f7443" ? null : accent }) });
      await reload(); await refresh(); onStatus("Branding saved.");
    } catch (reason) { fail(reason, "Branding could not be saved"); }
  }
  async function upload(file: File) {
    const body = new FormData(); body.append("file", file);
    try { await api<Branding>("/branding/logo", { method: "PUT", body }); await reload(); onStatus("Logo updated."); }
    catch (reason) { fail(reason, "Logo could not be uploaded"); }
    finally { if (fileRef.current) fileRef.current.value = ""; }
  }
  async function removeLogo() {
    try { await api<Branding>("/branding/logo", { method: "DELETE" }); await reload(); onStatus("Logo removed."); }
    catch (reason) { fail(reason, "Logo could not be removed"); }
  }

  return <form className="settings-card branding-settings" onSubmit={(event) => void save(event)} key={branding?.companyName ?? "branding"}>
    <header><h2>Company branding</h2><p>Shown to everyone in your company: in the sidebar, on buttons and highlights, and on the sign-in page of a single-company installation.</p></header>
    <div className="settings-fields">
      <label>Company name<input name="companyName" defaultValue={branding?.companyName ?? ""} required maxLength={160} /></label>
      <fieldset className="accent-picker"><legend>Accent colour</legend>
        <div className="accent-swatches">{ACCENT_PRESETS.map((preset) => <button type="button" key={preset.value} className="accent-swatch" style={{ background: preset.value }} aria-label={preset.name} aria-pressed={accent.toLowerCase() === preset.value} onClick={() => setAccent(preset.value)} />)}</div>
        <label className="accent-custom">Custom<input type="color" value={/^#[0-9a-f]{6}$/i.test(accent) ? accent : "#1f7443"} onChange={(event) => setAccent(event.target.value)} aria-label="Custom accent colour" /><code>{accent}</code></label>
        {!readable && <div className="form-error" role="alert">This colour is too light for white button text. Choose a darker shade.</div>}
        <div className="accent-preview" aria-hidden><span className="preview-button" style={{ background: accent }}>Handover</span><span className="preview-pill" style={{ color: accent, borderColor: accent }}>Current</span></div>
      </fieldset>
      <fieldset className="logo-picker"><legend>Logo</legend>
        <div className="logo-preview">{branding?.logoVersion ? <BrandMark size={56} /> : <><ImageSquare size={32} aria-hidden /><small>No logo</small></>}</div>
        <p className="field-help">PNG, JPEG or WebP, up to 256 KB. A wide logo on a transparent background works best.</p>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="visually-hidden" id="logo-file" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
        <div className="logo-actions"><label htmlFor="logo-file" className="secondary-button"><UploadSimple /> {branding?.logoVersion ? "Replace logo" : "Upload logo"}</label>
          {branding?.logoVersion && <button type="button" className="secondary-button" onClick={() => void removeLogo()}><Trash /> Remove</button>}</div>
      </fieldset>
    </div>
    <footer><button className="primary-button" disabled={!readable}>Save branding</button></footer>
  </form>;
}
