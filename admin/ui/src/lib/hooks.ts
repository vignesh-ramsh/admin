import { neighbour, noWheelYet, stepOf, wheelStep } from "./neighbour";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type RefCallback } from "react";

export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

/** Breakpoints shared by every responsive decision in the shell. */
export const usePhone = () => useMediaQuery("(max-width: 639px)");
/** Press-and-hold, by touch or with the mouse: after `ms` without moving, calls `onLong(key)` and swallows the click
 *  that follows the release. `bind(key)` gives the props for one element; with `enabled` off it gives none. A touch's
 *  context menu (the phone's own long-press menu) is suppressed; a right-click with the mouse is left alone. */
export function useLongPress(onLong: (key: string) => void, enabled: boolean, ms = 450) {
  const timer = useRef(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const touch = useRef(false);
  const cancel = () => { window.clearTimeout(timer.current); start.current = null; };
  useEffect(() => cancel, []);
  return (key: string): HTMLAttributes<HTMLElement> => {
    if (!enabled) return {};
    return {
      onPointerDown: (e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest("[role=separator]")) return;
        fired.current = false;
        touch.current = e.pointerType !== "mouse";
        start.current = { x: e.clientX, y: e.clientY };
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => { fired.current = true; start.current = null; navigator.vibrate?.(12); onLong(key); }, ms);
      },
      onPointerMove: (e) => { const s = start.current; if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) cancel(); },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onClickCapture: (e) => { if (fired.current) { fired.current = false; e.preventDefault(); e.stopPropagation(); } },
      onContextMenu: (e) => { if (touch.current) e.preventDefault(); },
    };
  };
}

export const useBelowLg = () => useMediaQuery("(max-width: 1023px)");
export const useBelowXl = () => useMediaQuery("(max-width: 1279px)");

export function isEditableTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
}

const underPopUp = () => document.querySelector("[aria-modal='true'],[role='dialog']") !== null;

/** Steps through `ids`, tables or schema files: Shift+↓ / Shift+↑ anywhere on the page, or the mouse wheel over the open
 *  one's name. Not while typing, nor under a pop-up, where the same keys step through the rows (RowPanel).
 *  Returns the ref for the element around the name's button. */
export function useStepThrough(ids: string[], active: string | null, open: (id: string) => void): RefCallback<HTMLElement> {
  const go = (step: 1 | -1) => {
    const to = neighbour(ids, active, step);
    if (to !== undefined) open(to);
  };
  const latest = useRef(go);
  useEffect(() => { latest.current = go; });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const step = stepOf(e);
      if (!step || active === null || isEditableTarget(e.target) || underPopUp()) return;
      e.preventDefault(); // at either end too: the page must not scroll instead
      go(step);
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  });

  const wheel = useRef(noWheelYet());
  const spot = useRef<{ x: number; y: number } | null>(null); // where the pointer was at the last step
  return useCallback((box: HTMLElement | null) => {
    if (!box) return;
    const on = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || underPopUp()) return; // zoom, or sideways
      // A shorter name can leave a pointer that has not moved beside it: that still counts as on the name.
      const still = spot.current !== null && Math.hypot(e.clientX - spot.current.x, e.clientY - spot.current.y) < 4;
      if (!still && !(e.target as Element).closest("button")) return;
      e.preventDefault();
      const step = wheelStep(wheel.current, e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1), e.timeStamp);
      if (!step) return;
      spot.current = { x: e.clientX, y: e.clientY };
      latest.current(step);
    };
    // React's own onWheel is passive, so it could not stop the page from scrolling along.
    box.addEventListener("wheel", on, { passive: false });
    return () => box.removeEventListener("wheel", on);
  }, []);
}

/** `value`, but only after it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useLocalState<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (next: T | ((p: T) => T)) => {
      setV((prev) => {
        const val = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        try {
          localStorage.setItem(key, JSON.stringify(val));
        } catch {
          /* storage unavailable — keep in memory */
        }
        return val;
      });
    },
    [key],
  );
  return [v, set];
}

/** Like useState, but kept for the browser tab: leaving the page and coming back finds the value again. */
export function useSessionState<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (next: T) => {
      setV(next);
      try {
        sessionStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* storage unavailable: keep in memory */
      }
    },
    [key],
  );
  return [v, set];
}

export function useOutside(refs: React.RefObject<HTMLElement | null>[], onOutside: () => void, active: boolean) {
  const cb = useRef(onOutside);
  cb.current = onOutside;
  useEffect(() => {
    if (!active) return;
    const on = (e: PointerEvent) => {
      if (refs.some((r) => r.current && r.current.contains(e.target as Node))) return;
      cb.current();
    };
    document.addEventListener("pointerdown", on, true);
    return () => document.removeEventListener("pointerdown", on, true);
  }, [active, refs]);
}

export function useElementWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function copyText(text: string): Promise<boolean> {
  try {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

/** True when a dialog is open on top of the detail pop-up a handler lives in. Given the element the handler's pop-up
 *  contains, it is true only for a dialog opened after that pop-up, so a pop-up opened over another one still
 *  answers its own keys while the one underneath stays quiet. */
export const modalAbove = (from?: Element | null) => {
  const all = [...document.querySelectorAll("[aria-modal='true']")];
  const own = from?.closest("[aria-modal='true']");
  return own ? all.indexOf(own) < all.length - 1 : all.length > 1;
};
