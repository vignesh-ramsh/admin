import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, AlertTriangle, Info, Loader2, X } from "lucide-react";
import { cn } from "../lib/cn";

type Kind = "success" | "error" | "info" | "busy";
interface ToastItem {
  id: number;
  kind: Kind;
  title: string;
  detail?: string;
  action?: { label: string; run: () => void };
  /** Shown until it is dismissed. */
  stay?: boolean;
}
interface Ctx {
  /** `id` replaces that message, or shows it again if it was dismissed. Returns the message's id. */
  show: (t: Omit<ToastItem, "id">, id?: number) => number;
}
const ToastCtx = createContext<Ctx | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const show = useCallback(
    (t: Omit<ToastItem, "id">, replaces?: number) => {
      const id = replaces ?? ++seq.current;
      setItems((xs) => (xs.some((x) => x.id === id) ? xs.map((x) => (x.id === id ? { ...t, id } : x)) : [...xs.slice(-3), { ...t, id }]));
      if (!t.stay && t.kind !== "busy") window.setTimeout(() => dismiss(id), t.action ? 7000 : 4200);
      return id;
    },
    [dismiss],
  );
  const Icon = { success: CheckCircle2, error: AlertTriangle, info: Info, busy: Loader2 };
  const tone = { success: "text-success", error: "text-danger", info: "text-info", busy: "animate-spin text-text-faint" };
  return (
    <ToastCtx.Provider value={{ show }}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex flex-col items-center gap-2 p-4 pb-[max(64px,calc(env(safe-area-inset-bottom)+56px))] sm:items-end">
        {items.map((t) => {
          const I = Icon[t.kind];
          return (
            <div key={t.id} className="pointer-events-auto flex w-full max-w-sm animate-sheet-up items-start gap-3 rounded-xl bg-surface p-3 shadow-float">
              <I size={17} className={cn("mt-0.5 shrink-0", tone[t.kind])} />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-text">{t.title}</p>
                {t.detail && <p className="mt-0.5 text-[12.5px] text-text-muted">{t.detail}</p>}
              </div>
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    t.action!.run();
                    dismiss(t.id);
                  }}
                  className="shrink-0 rounded-md px-2 py-1 text-[13px] font-semibold text-accent-700 hover:bg-hover dark:text-accent-300"
                >
                  {t.action.label}
                </button>
              )}
              <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="shrink-0 rounded p-0.5 text-text-faint hover:text-text">
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const c = useContext(ToastCtx);
  if (!c) throw new Error("useToast outside ToastProvider");
  return {
    success: (title: string, detail?: string, action?: ToastItem["action"]) => c.show({ kind: "success", title, detail, action }),
    error: (title: string, detail?: string) => c.show({ kind: "error", title, detail }),
    info: (title: string, detail?: string, action?: ToastItem["action"]) => c.show({ kind: "info", title, detail, action }),
    /** For something that takes a while: stays, with a spinner, until `done` puts the outcome in its place. */
    busy: (title: string, detail?: string) => {
      const id = c.show({ kind: "busy", title, detail });
      return { done: (t: Omit<ToastItem, "id">) => void c.show(t, id) };
    },
  };
}
