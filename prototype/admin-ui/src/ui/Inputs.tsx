import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "../lib/cn";

/* 16px on phones (no iOS focus-zoom), 13px from sm up. */
export const CONTROL =
  "w-full rounded-md border border-border-strong bg-surface text-text placeholder:text-text-faint shadow-card outline-none transition-[border,box-shadow] " +
  "hover:border-text-faint focus:border-accent-500 focus:ring-3 focus:ring-accent-500/20 disabled:opacity-60 " +
  "text-base sm:text-[13px]";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; mono?: boolean; leading?: ReactNode; trailing?: ReactNode }>(
  function Input({ className, invalid, mono, leading, trailing, ...rest }, ref) {
    if (leading || trailing) {
      return (
        <div className={cn("relative flex items-center", className)}>
          {leading && <span className="pointer-events-none absolute left-2.5 flex text-text-faint">{leading}</span>}
          <input
            ref={ref}
            className={cn(CONTROL, "h-8 max-sm:h-10", leading ? "pl-8" : "pl-2.5", trailing ? "pr-8" : "pr-2.5", mono && "font-mono", invalid && "border-danger focus:border-danger focus:ring-danger/20")}
            {...rest}
          />
          {trailing && <span className="absolute right-1.5 flex">{trailing}</span>}
        </div>
      );
    }
    return (
      <input
        ref={ref}
        className={cn(CONTROL, "h-8 px-2.5 max-sm:h-10", mono && "font-mono", invalid && "border-danger focus:border-danger focus:ring-danger/20", className)}
        {...rest}
      />
    );
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean; mono?: boolean }>(function Textarea(
  { className, invalid, mono, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cn(CONTROL, "min-h-20 px-2.5 py-2 leading-relaxed", mono && "font-mono text-[12.5px]", invalid && "border-danger", className)} {...rest} />;
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={cn("relative", className)}>
      <select className={cn(CONTROL, "h-8 cursor-pointer appearance-none pl-2.5 pr-8 max-sm:h-10")} {...rest}>
        {children}
      </select>
      <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-text-faint" />
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled, size = "md" }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean; size?: "sm" | "md" }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
        size === "md" ? "h-5 w-9" : "h-4 w-7",
        checked ? "bg-accent-action" : "bg-border-strong",
      )}
    >
      <span
        className={cn(
          "inline-block rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/.3)] transition-transform",
          size === "md" ? "h-4 w-4" : "h-3 w-3",
          checked ? (size === "md" ? "translate-x-[18px]" : "translate-x-[14px]") : "translate-x-0.5",
        )}
      />
    </button>
  );
}

export function Checkbox({ checked, indeterminate, onChange, label, className }: { checked: boolean; indeterminate?: boolean; onChange: (v: boolean) => void; label: string; className?: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
      className={cn(
        "relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors before:absolute before:-inset-2.5 before:content-['']",
        checked || indeterminate ? "border-accent-action bg-accent-action text-accent-fg" : "border-border-strong bg-surface hover:border-text-faint",
        className,
      )}
    >
      {indeterminate ? <span className="h-0.5 w-2 rounded bg-current" /> : checked ? <Check size={12} strokeWidth={3} /> : null}
    </button>
  );
}

export function Field({ label, hint, error, children, htmlFor, aside, className }: { label: ReactNode; hint?: ReactNode; error?: string | null; children: ReactNode; htmlFor?: string; aside?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="text-[13px] font-medium text-text">
          {label}
        </label>
        {aside}
      </div>
      {children}
      {error ? <p className="text-[12.5px] text-danger">{error}</p> : hint ? <p className="text-[12.5px] leading-snug text-text-faint">{hint}</p> : null}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder, className, inputRef, kbd, onKeyDown, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; inputRef?: React.Ref<HTMLInputElement>; kbd?: string; onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>; autoFocus?: boolean }) {
  const id = useId();
  return (
    <div className={cn("relative flex items-center", className)}>
      <Search size={14} className="pointer-events-none absolute left-2.5 text-text-faint" />
      <input
        id={id}
        ref={inputRef}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.stopPropagation();
            onChange("");
          }
          onKeyDown?.(e);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className={cn(CONTROL, "h-8 pl-8 pr-8 max-sm:h-10")}
      />
      {value ? (
        <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded text-text-faint hover:bg-hover hover:text-text">
          <X size={13} />
        </button>
      ) : kbd ? (
        <kbd className="pointer-events-none absolute right-2 rounded border border-border px-1 font-sans text-[11px] text-text-faint max-sm:hidden">{kbd}</kbd>
      ) : null}
    </div>
  );
}
