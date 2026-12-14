import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "../lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "danger-ghost";
type Size = "xs" | "sm" | "md";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent-action text-accent-fg hover:brightness-[.96] active:brightness-90 shadow-[inset_0_1px_0_rgb(255_255_255/.12),0_1px_2px_rgb(0_0_0/.12)] disabled:opacity-50",
  secondary: "bg-surface text-text border border-border-strong hover:bg-hover active:bg-active shadow-card disabled:opacity-50",
  ghost: "text-text-muted hover:bg-hover hover:text-text active:bg-active disabled:opacity-50",
  danger: "bg-danger text-white hover:brightness-95 shadow-card disabled:opacity-50",
  "danger-ghost": "text-danger hover:bg-danger-bg disabled:opacity-50",
};
const SIZES: Record<Size, string> = {
  xs: "h-7 px-2 text-[12.5px] gap-1 rounded-md",
  sm: "h-8 px-2.5 text-[13px] gap-1.5 rounded-md max-sm:h-10 max-sm:px-3",
  md: "h-9 px-3.5 text-sm gap-2 rounded-lg max-sm:h-11",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  kbd?: string;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "sm", loading, icon, kbd, disabled, className, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || loading}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium transition-[background,color,filter,box-shadow] duration-100",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 size={14} className="animate-spin" /> : icon}
      {children}
      {kbd && <Kbd className={cn("ml-0.5 max-sm:hidden", (variant === "primary" || variant === "danger") && "border-white/30! bg-white/15! text-current! opacity-90")}>{kbd}</Kbd>}
    </button>
  );
});

export const IconButton = forwardRef<
  HTMLButtonElement,
  { label: string; icon: ReactNode; size?: "xs" | "sm" | "md"; active?: boolean; /** A switched-on toggle: shown as selected. */ pressed?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>
>(function IconButton({ label, icon, size = "sm", active, pressed, className, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-40",
        pressed ? "bg-selected text-accent-700 hover:bg-selected dark:text-accent-300" : "text-text-muted hover:bg-hover hover:text-text active:bg-active",
        size === "xs" && "h-6 w-6",
        size === "sm" && "h-8 w-8 max-sm:h-10 max-sm:w-10",
        size === "md" && "h-9 w-9 max-sm:h-11 max-sm:w-11",
        active && !pressed && "bg-active text-text",
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  );
});

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-border bg-sunken px-1 font-sans text-[11px] font-medium leading-none text-text-faint",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
