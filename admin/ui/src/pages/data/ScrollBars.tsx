import { useEffect, useState, type RefObject } from "react";
import { cn } from "../../lib/cn";

/** How long the indicators stay after the last movement or scroll. */
const LINGER_MS = 2500;

interface Bar { at: number; size: number }

/* Thin scroll indicators for a table whose own scrollbars are hidden (`scrollbar-none`). Drawn over the scrolling box,
   so place it next to that box inside a `relative` wrapper. They show while the table scrolls and while a mouse moves
   over it, stay for a moment after the last movement, and go at once when the pointer leaves. A touch screen has no
   hover, so there they show only while scrolling. They are only a display: the wheel, a trackpad, a touch drag or the
   header wheel do the scrolling. The state lives here, so a mouse move redraws these two bars and not the table. */
export function ScrollBars({ target }: { target: RefObject<HTMLElement | null> }) {
  const [state, setState] = useState<{ x: Bar | null; y: Bar | null; shown: boolean }>({ x: null, y: null, shown: false });

  useEffect(() => {
    const el = target.current;
    if (!el) return;
    let timer: number | undefined;
    let shown = false;
    const bar = (scroll: number, total: number, view: number): Bar | null => (total > view + 1 ? { at: (scroll / total) * view, size: Math.max(24, (view / total) * view) } : null);
    const measure = () => ({ x: bar(el.scrollLeft, el.scrollWidth, el.clientWidth), y: bar(el.scrollTop, el.scrollHeight, el.clientHeight) });
    const wake = (remeasure: boolean) => {
      if (remeasure || !shown) setState({ ...measure(), shown: true });
      shown = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(hide, LINGER_MS);
    };
    function hide() {
      window.clearTimeout(timer);
      if (!shown) return;
      shown = false;
      setState((s) => ({ ...s, shown: false }));
    }
    const onScroll = () => wake(true);
    const onMove = (e: PointerEvent) => { if (e.pointerType === "mouse") wake(false); };
    const onLeave = (e: PointerEvent) => { if (e.pointerType === "mouse") hide(); };
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointerenter", onMove);
    el.addEventListener("pointermove", onMove, { passive: true });
    el.addEventListener("pointerleave", onLeave);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("pointerenter", onMove);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, [target]);

  return (
    <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0 z-40 transition-opacity duration-200", state.shown ? "opacity-100" : "opacity-0")}>
      {state.x && <span className="absolute bottom-1 h-1.5 rounded-full bg-border-strong" style={{ left: state.x.at + 2, width: state.x.size - 4 }} />}
      {state.y && <span className="absolute right-1 w-1.5 rounded-full bg-border-strong" style={{ top: state.y.at + 2, height: state.y.size - 4 }} />}
    </div>
  );
}
