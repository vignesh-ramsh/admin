import type { ReactNode } from "react";
import { cn } from "../lib/cn";

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

const TONES: Record<Tone, string> = {
  neutral: "bg-active text-text-muted",
  accent: "bg-accent-100 text-accent-800 dark:bg-accent-900 dark:text-accent-200",
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  info: "bg-info-bg text-info",
};

export function Badge({ tone = "neutral", dot, children, className, title }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[12px] font-medium leading-none", TONES[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/* A SELECT value's colour: common workflow words carry their learned
   meaning (Approved = success …); anything else gets a stable hue from a
   hash, so the same option is always the same colour. */
const KNOWN: Record<string, Tone> = {
  active: "success", approved: "success", won: "success", clean: "success", in: "success",
  pending: "warning", probation: "warning", proposal: "warning", negotiation: "warning", transfer: "warning",
  rejected: "danger", lost: "danger", locked: "danger", infected: "danger", out: "danger",
  inactive: "neutral", cancelled: "neutral",
  "on leave": "info", qualified: "info",
};
const CYCLE: Tone[] = ["info", "accent", "success", "warning", "neutral"];

export function toneFor(value: string): Tone {
  const k = value.toLowerCase();
  if (KNOWN[k]) return KNOWN[k];
  let h = 0;
  for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0;
  return CYCLE[h % CYCLE.length];
}

export function OptionPill({ value, className }: { value: string; className?: string }) {
  return (
    <Badge tone={toneFor(value)} dot className={className}>
      {value}
    </Badge>
  );
}
