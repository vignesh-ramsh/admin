import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { roles as rolesApi } from "@/api/endpoints";
import { keys } from "@/api/query";
import type { AccessKey, Session, User } from "@/api/types";
import type { Tone } from "../ui/Badge";

/* What the Users and Roles pages share: how a person is named, what a session or key's state is, and
   one place that knows which cached lists a change to users, roles or their access goes stale in. */

export const SUPERUSER = "Superuser";

type Nameable = { full_name?: string | null; email: string; username?: string | null };

export const nameOf = (u: Nameable | undefined) => u?.full_name || u?.username || u?.email || "Unknown";

/** What names a person to the server: their username. The email only for an account from before usernames were required. */
export const loginOf = (u: { username?: string | null; email: string }) => u.username || u.email;

/** Why a new username would be refused, or null. The server has the last word (authn's hooks/_users.py). */
export const usernameProblem = (name: string) =>
  /\s/.test(name) ? "No spaces." : /[@:]/.test(name) ? "No @ or : in a username." : name.length > 32 ? "32 characters at most." : null;

export type KeyState = "active" | "expiring" | "expired" | "revoked";
export type SessionState = "active" | "expired" | "revoked";

const EXPIRING_DAYS = 7;

export function sessionState(s: Pick<Session, "revoked_at" | "expires_at">): SessionState {
  if (s.revoked_at) return "revoked";
  return new Date(s.expires_at).getTime() <= Date.now() ? "expired" : "active";
}

export function keyState(k: Pick<AccessKey, "revoked_at" | "expires_at">): KeyState {
  if (k.revoked_at) return "revoked";
  if (!k.expires_at) return "active";
  const end = new Date(k.expires_at).getTime();
  if (end <= Date.now()) return "expired";
  return end - Date.now() <= EXPIRING_DAYS * 86_400_000 ? "expiring" : "active";
}

export const KEY_TONE: Record<KeyState, Tone> = { active: "success", expiring: "warning", expired: "neutral", revoked: "neutral" };

export const rolesOf = (u: Pick<User, "has_roles">) => u.has_roles ?? [];

/** Every role, once, shared by the pickers and filters of both pages (a console has a handful, not thousands). */
export function useRoleList() {
  return useQuery({ queryKey: keys.roles(""), queryFn: () => rolesApi.list({ limit: 100 }), staleTime: 30_000 });
}

/** Marks stale everything that shows who has which role, who may sign in or who is signed in. */
export function useInvalidateAccess() {
  const qc = useQueryClient();
  return useCallback(() => {
    for (const key of ["users", "user", "user-counts", "roles", "role-members", "role-candidates", "role-member-counts", "role-key-counts", "user-sessions", "user-keys", "sessions", "session-counts", "access-keys", "key-counts", "role-keys"]) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
  }, [qc]);
}

/** "Firefox on Linux" from a User-Agent string; the raw string when it is not a browser we recognise. */
export function clientOf(userAgent: string | null | undefined): { label: string; browser: boolean } {
  const ua = userAgent?.trim();
  if (!ua) return { label: "Unknown client", browser: false };
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const system = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux|X11/.test(ua) ? "Linux" : null;
  if (browser) return { label: system ? `${browser} on ${system}` : browser, browser: true };
  return { label: ua.length > 40 ? `${ua.slice(0, 40)}…` : ua, browser: false };
}
