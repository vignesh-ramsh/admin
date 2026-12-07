import { useSyncExternalStore } from "react";

/* A tiny external store, and the one hand-off between pages. */

export function createStore<T>(init: () => T) {
  let v: T | null = null;
  const subs = new Set<() => void>();
  const get = () => (v ??= init());
  const set = (next: T | ((p: T) => T)) => {
    v = typeof next === "function" ? (next as (p: T) => T)(get()) : next;
    subs.forEach((f) => f());
  };
  const subscribe = (cb: () => void) => {
    subs.add(cb);
    return () => void subs.delete(cb);
  };
  return { get, set, use: (): T => useSyncExternalStore(subscribe, get) };
}

/** A page that links to a record of another page leaves its id here; the target page opens it. */
export const focusStore = createStore<{ kind: "user" | "role" | "key" | "run"; id: string } | null>(() => null);
