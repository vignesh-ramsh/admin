import { useEffect, useRef } from "react";
import { Check, Moon, SlidersHorizontal, Sun } from "lucide-react";
import { useTheme } from "@engine/theme/ThemeContext";
import type { ThemePreset } from "@engine/theme/presets";
import { cn } from "../lib/cn";
import { Popover, MenuSep } from "../ui/Popover";
import { Kbd } from "../ui/Button";

/** A preset's OWN colours as a tiny UI — inline styles, never the live
 *  tokens, so each card shows itself whatever theme is applied. */
export function PresetSwatch({ p, className }: { p: ThemePreset; className?: string }) {
  return (
    <span className={cn("flex h-9 w-14 shrink-0 overflow-hidden rounded-md border", className)} style={{ background: p.canvas, borderColor: p.borderStrong }} aria-hidden="true">
      <span className="h-full w-3.5" style={{ background: p.surface, borderRight: `1px solid ${p.border}` }} />
      <span className="flex flex-1 flex-col justify-center gap-1 px-1.5">
        <span className="h-1 w-full rounded-full" style={{ background: p.text, opacity: 0.85 }} />
        <span className="h-1 w-2/3 rounded-full" style={{ background: p.textFaint }} />
        <span className="h-1.5 w-1/2 rounded-sm" style={{ background: p.accent }} />
      </span>
    </span>
  );
}

/* Hover (or arrow to) a preset to preview it on the whole app; click to
   keep it. Leaving restores the committed preset — the engine's own
   previewPreset/setPresetName contract, unchanged. */
export function ThemeMenu({ anchor, open, onClose, onCustomize }: { anchor: HTMLElement | null; open: boolean; onClose: () => void; onCustomize: () => void }) {
  const { presets, presetName, previewPreset, setPresetName, isCustomPresetName } = useTheme();
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const i = Math.max(0, presets.findIndex((p) => p.name === presetName));
    requestAnimationFrame(() => (list.current?.querySelectorAll<HTMLButtonElement>("[data-preset]")[i])?.focus());
  }, [open, presets, presetName]);

  const close = () => {
    previewPreset(null);
    onClose();
  };

  return (
    <Popover anchor={anchor} open={open} onClose={close} placement="bottom-end" width={300} title="Theme" className="p-1.5">
      <div className="flex items-center justify-between px-2 pt-1 pb-2 max-sm:hidden">
        <p className="text-[13px] font-semibold">Theme</p>
        <span className="flex items-center gap-1 text-[12px] text-text-faint">
          Preview with <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
        </span>
      </div>
      <div
        ref={list}
        role="listbox"
        aria-label="Theme presets"
        className="flex flex-col gap-0.5"
        onMouseLeave={() => previewPreset(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          const items = [...(list.current?.querySelectorAll<HTMLButtonElement>("[data-preset]") ?? [])];
          const i = items.indexOf(document.activeElement as HTMLButtonElement);
          const next = items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length];
          next?.focus();
        }}
      >
        {presets.map((p) => {
          const committed = p.name === presetName;
          return (
            <button
              key={p.name}
              data-preset
              role="option"
              aria-selected={committed}
              type="button"
              onMouseEnter={() => previewPreset(p)}
              onFocus={() => previewPreset(p)}
              onClick={() => {
                setPresetName(p.name);
                onClose();
              }}
              className={cn("flex items-center gap-3 rounded-lg p-1.5 text-left outline-none hover:bg-hover focus-visible:bg-hover focus-visible:ring-2 focus-visible:ring-accent-500/40 max-sm:p-2", committed && "bg-selected")}
            >
              <PresetSwatch p={p} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{p.name}</span>
                <span className="flex items-center gap-1 text-[12px] text-text-faint">
                  {p.appearance === "dark" ? <Moon size={11} /> : <Sun size={11} />}
                  {p.appearance === "dark" ? "Dark" : "Light"}
                  {isCustomPresetName(p.name) && " · custom"}
                </span>
              </span>
              {committed && <Check size={15} className="shrink-0 text-accent-700 dark:text-accent-300" />}
            </button>
          );
        })}
      </div>
      <MenuSep />
      <button type="button" onClick={onCustomize} className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-[13px] font-medium text-text hover:bg-hover">
        <SlidersHorizontal size={14} className="text-text-faint" />
        Theme studio
        <span className="ml-auto text-[12px] font-normal text-text-faint">make and publish</span>
      </button>
    </Popover>
  );
}
