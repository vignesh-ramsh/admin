import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "../lib/cn";
import { IconButton } from "./Button";

function useEscape(onClose: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [onClose, active]);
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

/* Side panel: docks right on desktop (inline, beside the content, when
   `inline`), overlays as a drawer on tablet, full-screen sheet on phone. */
export function Sheet({ onClose, children, width = 520, label }: { onClose: () => void; children: ReactNode; width?: number; label: string }) {
  useEscape(onClose);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex justify-end">
      <div className="absolute inset-0 animate-fade-in bg-overlay" onClick={onClose} />
      <aside role="dialog" aria-label={label} style={{ width }} className="relative flex h-full max-w-full animate-sheet-right flex-col bg-surface shadow-float max-sm:!w-full">
        {children}
      </aside>
    </div>,
    document.body,
  );
}
