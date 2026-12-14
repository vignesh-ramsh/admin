import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2, X } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "./Button";

/** The open layers, oldest first: Escape closes only the newest, so a dialog over the row pop-up does not
 *  close the pop-up with it. */
const escapeStack: object[] = [];

function useEscape(onClose: () => void, active = true) {
  const token = useRef({}).current;
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    if (!active) return;
    escapeStack.push(token);
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape" && escapeStack[escapeStack.length - 1] === token) {
        e.stopPropagation();
        latest.current();
      }
    };
    document.addEventListener("keydown", on);
    return () => {
      document.removeEventListener("keydown", on);
      const i = escapeStack.indexOf(token);
      if (i >= 0) escapeStack.splice(i, 1);
    };
  }, [active, token]);
}

function useFocusReturn() {
  const prev = useRef<Element | null>(null);
  useEffect(() => {
    prev.current = document.activeElement;
    return () => {
      if (prev.current instanceof HTMLElement) prev.current.focus();
    };
  }, []);
}

/* Centered dialog on desktop; a full-height sheet from the bottom on phones. */
export function Dialog({
  title,
  description,
  onClose,
  children,
  footer,
  size = "md",
  icon,
  bodyClassName,
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  icon?: ReactNode;
  bodyClassName?: string;
}) {
  useEscape(onClose);
  useFocusReturn();
  const widths = { sm: "sm:max-w-md", md: "sm:max-w-xl", lg: "sm:max-w-3xl", xl: "sm:max-w-5xl" };
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 animate-fade-in bg-overlay backdrop-blur-[2px]" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          "relative flex max-h-[92dvh] w-full animate-sheet-up flex-col overflow-hidden rounded-t-2xl bg-surface shadow-float sm:max-h-[86dvh] sm:animate-pop-in sm:rounded-2xl",
          widths[size],
        )}
      >
        <div className="flex items-start gap-3 px-5 pt-4 pb-3">
          {icon && <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-active text-text-muted">{icon}</div>}
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold leading-6 text-text">{title}</h2>
            {description && <p className="mt-0.5 text-[13px] leading-snug text-text-muted">{description}</p>}
          </div>
          <IconButton label="Close" icon={<X size={16} />} onClick={onClose} className="-mr-1.5 -mt-0.5" />
        </div>
        <div className={cn("scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5", bodyClassName)}>{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-sunken px-5 py-3 pb-[max(12px,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* Detail pop-up: a centred modal that can be maximized to fill the
   window. Phones always get it full-screen. Replaces the old side drawer
   everywhere, so details never slide in from the edge. Content (SheetFrame,
   RowPanel) reads the maximize state through useDetailModal(). */
const DetailCtx = createContext<{ maximized: boolean; toggle: () => void } | null>(null);
export const useDetailModal = () => useContext(DetailCtx);

export function MaximizeButton() {
  const ctx = useDetailModal();
  if (!ctx) return null;
  return (
    <IconButton
      label={ctx.maximized ? "Restore size (M)" : "Maximize (M)"}
      icon={ctx.maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
      onClick={ctx.toggle}
      className="max-sm:hidden"
    />
  );
}

export function Sheet({ onClose, children, width = 520, label }: { onClose: () => void; children: ReactNode; width?: number; label: string }) {
  useEscape(onClose);
  useFocusReturn();
  const [maximized, setMaximized] = useState(() => {
    try { return localStorage.getItem("proto-modal-max") === "1"; } catch { return false; }
  });
  const toggle = useCallback(() => setMaximized((m) => {
    try { localStorage.setItem("proto-modal-max", m ? "0" : "1"); } catch { /* ignore */ }
    return !m;
  }), []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "m" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      toggle();
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [toggle]);
  const ctx = useMemo(() => ({ maximized, toggle }), [maximized, toggle]);
  return createPortal(
    <DetailCtx.Provider value={ctx}>
      <div className={cn("fixed inset-0 z-[70] flex items-center justify-center", maximized ? "sm:p-3" : "sm:p-6")}>
        <div className="absolute inset-0 animate-fade-in bg-overlay backdrop-blur-[2px]" onClick={onClose} />
        <div
          role="dialog"
          aria-modal="true"
          aria-label={label}
          style={maximized ? undefined : { width: width + 200 }}
          className={cn(
            "relative flex h-full w-full flex-col overflow-hidden bg-surface shadow-float max-sm:animate-sheet-up sm:animate-pop-in sm:rounded-2xl",
            maximized ? "sm:h-full sm:w-full" : "sm:h-[min(780px,88dvh)] sm:max-w-[calc(100vw-48px)]",
          )}
        >
          {children}
        </div>
      </div>
    </DetailCtx.Provider>,
    document.body,
  );
}
