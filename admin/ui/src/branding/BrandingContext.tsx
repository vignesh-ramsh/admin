import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

/* The name and logo an administrator set in Settings (authn_console_name, authn_logo), read from authn's public
   GET /branding — the same answer the sign-in page shows. The last answer is kept in localStorage so a reload
   shows the right name at once instead of flashing ARC's own for a moment. */

export interface Branding {
  companyName: string;
  /** The logo's address, or null for ARC's own. */
  logoUrl: string | null;
}

const STORAGE_KEY = "arc-console-branding";
const DEFAULT_BRANDING: Branding = { companyName: "ARC Console", logoUrl: null };

function remembered(): Branding {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (raw && typeof raw.companyName === "string" && raw.companyName) return { companyName: raw.companyName, logoUrl: typeof raw.logoUrl === "string" && raw.logoUrl ? raw.logoUrl : null };
  } catch {
    /* nothing remembered, or not readable */
  }
  return DEFAULT_BRANDING;
}

const BrandingContext = createContext<Branding>(DEFAULT_BRANDING);

export function useBranding(): Branding {
  return useContext(BrandingContext);
}

/** ARC's own logo, which the console always ships with. */
export const ARC_LOGO = `${import.meta.env.BASE_URL}arc.svg`;

export function BrandingProvider({ children }: { children: ReactNode }) {
  const [branding, setBranding] = useState<Branding>(remembered);

  useEffect(() => {
    let cancelled = false;
    fetch("/branding", { credentials: "same-origin" })
      .then((res) => (res.ok ? (res.json() as Promise<{ company_name?: string; logo_url?: string }>) : null))
      .then((result) => {
        if (cancelled || !result?.company_name) return;
        const next = { companyName: result.company_name, logoUrl: result.logo_url || null };
        setBranding(next);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          /* storage full or blocked: the name still shows for this visit */
        }
      })
      .catch(() => {
        /* keep what is shown: the page works with ARC's own name and logo */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    document.title = branding.companyName;
  }, [branding.companyName]);

  return <BrandingContext.Provider value={branding}>{children}</BrandingContext.Provider>;
}
