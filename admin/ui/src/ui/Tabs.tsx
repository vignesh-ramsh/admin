import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { sideWheel } from "../lib/sideWheel";

export function Tabs<T extends string>({ value, onChange, items, className, size = "md" }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number | string; icon?: ReactNode }[]; className?: string; size?: "sm" | "md" }) {
  return (
    <div ref={sideWheel} role="tablist" className={cn("scrollbar-none flex items-center gap-1 overflow-x-auto", className)}>
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button
            key={it.value}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(it.value)}
            className={cn(
              "relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 font-medium transition-colors",
              size === "md" ? "h-9 text-[13px] max-sm:h-11" : "h-7 text-[12.5px]",
              active ? "text-text" : "text-text-muted hover:bg-hover hover:text-text",
            )}
          >
            {it.icon && <span className={cn("flex", active ? "text-accent-600 dark:text-accent-300" : "text-text-faint")}>{it.icon}</span>}
            {it.label}
            {it.count !== undefined && <span className={cn("rounded px-1 text-[11.5px] tnum", active ? "bg-active text-text-muted" : "text-text-faint")}>{it.count}</span>}
            {active && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent-action" />}
          </button>
        );
      })}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; title?: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex h-8 w-fit max-w-full shrink-0 items-center self-start rounded-md border border-border-strong bg-sunken p-0.5 max-sm:h-10">
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          role="radio"
          aria-checked={it.value === value}
          title={it.title}
          aria-label={it.title}
          onClick={() => onChange(it.value)}
          className={cn(
            "flex h-full items-center gap-1 rounded-[5px] px-2 text-[12.5px] font-medium transition-colors",
            it.value === value ? "bg-surface text-text shadow-[0_1px_2px_rgb(0_0_0/.12)]" : "text-text-faint hover:text-text",
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
