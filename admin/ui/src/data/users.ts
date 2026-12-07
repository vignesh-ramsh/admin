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

export const nameOf = (u: Nameable | undefined) => u?.full_name || u?.email || "Unknown";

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
    for (const key of ["users", "user", "user-counts", "roles", "role-members", "role-candidates", "role-member-counts", "role-key-counts", "user-sessions"]) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
  }, [qc]);
}
