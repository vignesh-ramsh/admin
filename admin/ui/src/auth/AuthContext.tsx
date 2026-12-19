import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import * as api from "../api/client";
import { useTheme } from "../theme/ThemeContext";

interface AuthApi {
  /** True once the initial whoami() bootstrap has resolved. Only meaningful as a
   *  brief loading gate on first mount — by the time it's false, this tab either
   *  has a profile or is already on its way to /authn (see AuthProvider below),
   *  so nothing here ever needs to render "not authenticated" itself. admin/ui
   *  carries no sign-in UI of its own: gateway's own guard (protect_spa, admin's
   *  register()) never lets an unauthenticated request reach this bundle in the
   *  first place — see docs/arc.MD's login-page split (authn/ui, "/authn"). */
  loading: boolean;
  email: string | null;
  username: string | null;
  fullName: string | null;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthApi | null>(null);

export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}

function applyServerTheme(
  theme: string | null,
  setPresetName: (name: string, opts?: { persist?: boolean }) => void,
) {
  // setPresetName itself resolves an unrecognized/legacy value down to a
  // real preset (theme/ThemeContext.tsx's resolvePresetName) — this only
  // needs to skip the call entirely when there's no server value at all.
  if (theme) setPresetName(theme, { persist: false });
}

/** Where an unauthenticated (or no-longer-authenticated) visitor goes — this
 *  bundle's one answer to "I'm not signed in" is always the same hard navigation,
 *  never a local UI state, because there's nothing here to show instead. */
function goToSignIn(): void {
  window.location.assign("/authn/");
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { setPresetName } = useTheme();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<api.Profile | null>(null);

  // The session itself lives in an httpOnly cookie the browser attaches
  // automatically — there's nothing in localStorage to read synchronously on
  // mount. A missing/invalid session (whoami() resolves null, or any call here
  // fails) means gateway's own guard somehow let this request through with no
  // valid cookie (or the cookie expired mid-session) — either way there is
  // nowhere to recover to inside this bundle, so it's a hard redirect, not a
  // local "logged out" state.
  useEffect(() => {
    let cancelled = false;
    api
      .whoami()
      .then((result) => {
        if (cancelled) return;
        if (result === null) {
          goToSignIn();
          return;
        }
        setProfile(result);
        applyServerTheme(result.theme, setPresetName);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) goToSignIn();
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const logout = async () => {
    await api.logout();
    goToSignIn();
  };

  return (
    <AuthContext.Provider
      value={{
        loading,
        email: profile?.email ?? null,
        username: profile?.username ?? null,
        fullName: profile?.full_name ?? null,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
