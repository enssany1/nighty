import { MoonStars } from "@phosphor-icons/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, appUrl } from "../api/client";

export interface Branding { companyName: string; accentColor: string | null; logoVersion: string | null; }
interface BrandingValue { branding: Branding | null; logoUrl: string | null; reload(): Promise<void>; }
const BrandingContext = createContext<BrandingValue>({ branding: null, logoUrl: null, reload: async () => undefined });

function mix(hex: string, other: string, amount: number) {
  const channel = (value: string, index: number) => parseInt(value.slice(index, index + 2), 16);
  return `#${[1, 3, 5].map((index) => Math.round(channel(hex, index) * (1 - amount) + channel(other, index) * amount).toString(16).padStart(2, "0")).join("")}`;
}

/** The accent colour replaces the default green everywhere: buttons, focus marks and highlights. */
export function applyAccent(accent: string | null, root: HTMLElement = document.documentElement) {
  const names = ["--green", "--green-dark", "--green-soft"];
  if (!accent) { names.forEach((name) => root.style.removeProperty(name)); return; }
  root.style.setProperty("--green", accent);
  root.style.setProperty("--green-dark", mix(accent, "#000000", 0.25));
  root.style.setProperty("--green-soft", mix(accent, "#ffffff", 0.88));
}

/** Loads the company's branding: the signed-in company's, or on the sign-in page the installation's single company, if any. */
export function BrandingProvider({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  const [branding, setBranding] = useState<Branding | null>(null);
  const reload = useCallback(async () => {
    try {
      const next = signedIn ? await api<Branding>("/branding") : await api<Branding | Record<string, never> | null>("/branding/public");
      setBranding(next && "companyName" in next ? next as Branding : null);
    } catch { setBranding(null); }
  }, [signedIn]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { applyAccent(branding?.accentColor ?? null); }, [branding?.accentColor]);
  const value = useMemo<BrandingValue>(() => ({
    branding, reload,
    logoUrl: branding?.logoVersion ? appUrl(`/api/branding/${signedIn ? "" : "public/"}logo?v=${branding.logoVersion}`) : null,
  }), [branding, reload, signedIn]);
  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBranding() { return useContext(BrandingContext); }

/** The company logo when one is set, otherwise Nighty's moon. */
export function BrandMark({ size = 28 }: { size?: number }) {
  const { branding, logoUrl } = useBranding();
  if (logoUrl) return <img className="brand-logo" src={logoUrl} alt={branding?.companyName ? `${branding.companyName} logo` : "Company logo"} style={{ maxHeight: size, maxWidth: size * 4 }} />;
  return <MoonStars size={size} weight="fill" aria-hidden="true" />;
}
