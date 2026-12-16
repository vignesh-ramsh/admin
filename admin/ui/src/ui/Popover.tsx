import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/cn";
import { useOutside, usePhone } from "../lib/hooks";

type Placement = "bottom-start" | "bottom-end" | "top-start" | "right-start";

/* Anchored floating panel. Positions itself against `anchor`, flips when
   it would leave the viewport, and — on phones, if `sheetOnPhone` — turns
   into a bottom sheet instead, which is what a thumb wants. */
export function Popover({
  anchor,
  open,
  onClose,
  children,
  placement = "bottom-start",
  className,
  sheetOnPhone = true,
  title,
  width,
  sheetClassName,
}: {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  placement?: Placement;
  className?: string;
  sheetOnPhone?: boolean;
  title?: string;
  width?: number;
  /** Classes for the content when it opens as a bottom sheet on a phone. */
  sheetClassName?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;
  const phone = usePhone();
  const asSheet = phone && sheetOnPhone;
  const [pos, setPos] = useState<{ top: number; left: number; maxH: number } | null>(null);

  useOutside([panel, anchorRef], onClose, open);

  useLayoutEffect(() => {
    if (!open || asSheet || !anchor) return;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const p = panel.current;
      const pw = p?.offsetWidth ?? width ?? 280;
      // The natural height, not the height after maxHeight has squeezed it: otherwise a panel that was cut short
      // once is measured short, and never gets the room it needs.
      const ph = p ? Math.max(p.offsetHeight, p.scrollHeight) : 300;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let top = placement.startsWith("top") ? a.top - ph - 6 : placement === "right-start" ? a.top : a.bottom + 6;
      let left = placement.endsWith("end") ? a.right - pw : placement === "right-start" ? a.right + 6 : a.left;
      if (top + ph > vh - 8 && placement.startsWith("bottom")) top = Math.max(8, a.top - ph - 6);
      // Beside a button at the foot of the screen (the account menu of the collapsed sidebar), line the panel's
      // bottom up with the button instead of letting it run off the screen and shrink.
      if (placement === "right-start" && top + ph > vh - 8) top = Math.max(8, Math.min(a.bottom, vh - 8) - ph);
      if (top < 8) top = 8;
      left = Math.min(Math.max(8, left), vw - pw - 8);
      setPos({ top, left, maxH: vh - top - 8 }); // the same 8px margin `top` was kept to, so a panel that fits is not squeezed
    };
    place();
    const ro = new ResizeObserver(place);
    if (panel.current) ro.observe(panel.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, anchor, placement, asSheet, width]);

  useLayoutEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        anchor?.focus();
      }
    };
    document.addEventListener("keydown", on, true);
    return () => document.removeEventListener("keydown", on, true);
  }, [open, onClose, anchor]);

  if (!open) return null;

  if (asSheet) {
    return createPortal(
      <div className="fixed inset-0 z-[95] flex flex-col justify-end">
        <div className="absolute inset-0 animate-fade-in bg-overlay" onClick={onClose} />
        <div ref={panel} role="dialog" aria-label={title} className="relative max-h-[85dvh] animate-sheet-up overflow-hidden rounded-t-2xl border-t border-border-strong bg-surface pb-[env(safe-area-inset-bottom)] shadow-float">
          <div className="flex justify-center pt-2 pb-1">
            <span className="h-1 w-10 rounded-full bg-border-strong" />
          </div>
          {title && <p className="px-4 pb-2 text-[15px] font-semibold">{title}</p>}
          <div className={cn("scrollbar-thin max-h-[calc(85dvh-48px)] overflow-y-auto", sheetClassName)}>{children}</div>
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={title}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, maxHeight: pos?.maxH, width }}
      className={cn("scrollbar-thin fixed z-[95] animate-pop-in overflow-y-auto rounded-xl bg-surface shadow-pop", className)}
    >
      {children}
    </div>,
    document.body,
  );
}

export function MenuItem({
  icon,
  children,
  kbd,
  onSelect,
  danger,
  active,
  hint,
  disabled,
}: {
  icon?: ReactNode;
  children: ReactNode;
  kbd?: string;
  onSelect: () => void;
  danger?: boolean;
  active?: boolean;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors max-sm:py-2.5 max-sm:text-[15px] disabled:opacity-40",
        danger ? "text-danger hover:bg-danger-bg" : "text-text hover:bg-hover",
        active && "bg-selected",
      )}
    >
      {icon && <span className={cn("flex w-4 shrink-0 justify-center", danger ? "text-danger" : "text-text-faint")}>{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint && <span className="shrink-0 text-[12px] text-text-faint">{hint}</span>}
      {kbd && <kbd className="shrink-0 font-sans text-[11px] text-text-faint max-sm:hidden">{kbd}</kbd>}
    </button>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <p className="px-2 pt-2 pb-1 text-[12px] font-medium text-text-faint">{children}</p>;
}
export function MenuSep() {
  return <div className="my-1 h-px bg-border" />;
}
