import { useMemo, useState } from "react";
import { AlertTriangle, Check, Moon, Palette, Sun } from "lucide-react";
import { useTheme } from "@engine/theme/ThemeContext";
import type { ThemePreset } from "@engine/theme/presets";
import { ACCENT_STEPS } from "@engine/lib/color";
import { cn } from "../lib/cn";
import { Dialog } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { Input, Select } from "../ui/Inputs";
import { Badge, OptionPill } from "../ui/Badge";
import { Segmented } from "../ui/Tabs";
import { CopyButton } from "../ui/Code";
import { useToast } from "../ui/Toast";

type ColorKey = "canvas" | "surface" | "border" | "borderStrong" | "text" | "textMuted" | "textFaint" | "accent" | "success" | "warning" | "danger" | "info";

const GROUPS: { label: string; fields: { key: ColorKey; label: string }[] }[] = [
  { label: "Surfaces", fields: [{ key: "canvas", label: "Background" }, { key: "surface", label: "Surface" }, { key: "border", label: "Border" }, { key: "borderStrong", label: "Border, strong" }] },
  { label: "Text", fields: [{ key: "text", label: "Text" }, { key: "textMuted", label: "Muted" }, { key: "textFaint", label: "Faint" }] },
  { label: "Brand", fields: [{ key: "accent", label: "Accent" }] },
  { label: "Status", fields: [{ key: "success", label: "Success" }, { key: "warning", label: "Warning" }, { key: "danger", label: "Danger" }, { key: "info", label: "Info" }] },
];

function lum(hex: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  const ch = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
function ratio(a: string, b: string): number | null {
  const la = lum(a);
  const lb = lum(b);
  if (la === null || lb === null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function presetSnippet(p: ThemePreset): string {
  const lines = (Object.keys(p) as (keyof ThemePreset)[]).map((k) => `    ${k}: ${JSON.stringify(p[k])},`);
  return `  {\n${lines.join("\n")}\n  },`;
}

/* Theme studio: the engine's "Improvise" flow, made legible. Every edit
   previews on the WHOLE app (previewPreset), the derived ramps the
   engine computes are shown as they change, contrast is checked, and the
   result can be saved locally or copied as a ready-to-paste entry for
   BUILTIN_PRESETS — publishing a theme is one paste into presets.ts. */
export function ThemeStudio({ onClose }: { onClose: () => void }) {
  const { preset, presets, previewPreset, addCustomPreset, isCustomPresetName, resolved } = useTheme();
  const toast = useToast();
  const [baseName, setBaseName] = useState(preset.name);
  const own = isCustomPresetName(preset.name);
  const [draft, setDraft] = useState<ThemePreset>(() => ({ ...preset, name: own ? preset.name : `${preset.name} custom` }));
  const [editingName] = useState<string | null>(own ? preset.name : null);
  const [error, setError] = useState<string | null>(null);

  const update = (next: ThemePreset) => {
    setDraft(next);
    previewPreset(next);
  };
  const close = () => {
    previewPreset(null);
    onClose();
  };
  const rebase = (name: string) => {
    const p = presets.find((x) => x.name === name);
    if (!p) return;
    setBaseName(name);
    update({ ...p, name: `${p.name} custom` });
  };

  const checks = useMemo(
    () => [
      { label: "Text on surface", r: ratio(draft.text, draft.surface), min: 4.5 },
      { label: "Muted on surface", r: ratio(draft.textMuted, draft.surface), min: 4.5 },
      { label: "Faint on surface", r: ratio(draft.textFaint, draft.surface), min: 3 },
      { label: "Button label on accent", r: ratio(resolved.actionFg, resolved.action), min: 4.5 },
    ],
    [draft, resolved.action, resolved.actionFg],
  );

  const save = () => {
    const res = addCustomPreset(draft, editingName);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    toast.success(`Theme "${draft.name.trim()}" saved`, "It's in the theme menu on this browser. Copy it as a preset to ship it to everyone.");
    onClose();
  };

  return (
    <Dialog
      title="Theme studio"
      description="Twelve colours in, a complete theme out. Changes preview on the whole console as you type."
      icon={<Palette size={16} />}
      onClose={close}
      size="xl"
      footer={
        <>
          <CopyButton text={presetSnippet({ ...draft, name: draft.name.trim() })} label="Copy as preset" className="mr-auto h-8 border border-border-strong bg-surface" />
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!draft.name.trim()} icon={<Check size={14} />}>
            {editingName && draft.name.trim() === editingName ? "Save changes" : "Save theme"}
          </Button>
        </>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
        <div className="flex flex-col gap-5">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">
              Name
              <Input value={draft.name} invalid={!!error} onChange={(e) => { setDraft({ ...draft, name: e.target.value }); setError(null); }} placeholder="e.g. Harbour" />
            </label>
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">
              Start from
              <Select value={baseName} onChange={(e) => rebase(e.target.value)}>
                {presets.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
              </Select>
            </label>
            <div className="flex flex-col gap-1.5 text-[13px] font-medium">
              Curve
              <Segmented
                label="Appearance curve"
                value={draft.appearance}
                onChange={(v) => update({ ...draft, appearance: v })}
                items={[{ value: "light", label: <><Sun size={13} /> Light</> }, { value: "dark", label: <><Moon size={13} /> Dark</> }]}
              />
            </div>
          </div>
          {error && <p className="-mt-3 text-[12.5px] text-danger">{error}</p>}

          {GROUPS.map((g) => (
            <fieldset key={g.label}>
              <legend className="mb-2 text-[12px] font-medium text-text-faint">{g.label}</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {g.fields.map((fd) => {
                  const v = draft[fd.key];
                  const hex = /^#[0-9a-f]{6}$/i.test(v);
                  return (
                    <label key={fd.key} className="flex items-center gap-2.5 rounded-lg border border-border p-1.5 pr-2 focus-within:border-accent-500">
                      <span className="relative h-8 w-8 shrink-0 overflow-hidden rounded-md border border-border-strong" style={{ background: v }}>
                        <input type="color" aria-label={`Pick ${fd.label}`} value={hex ? v : "#000000"} onChange={(e) => update({ ...draft, [fd.key]: e.target.value })} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                      </span>
                      <span className="w-24 shrink-0 text-[13px] text-text-muted">{fd.label}</span>
                      <input value={v} onChange={(e) => update({ ...draft, [fd.key]: e.target.value })} spellCheck={false} className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] outline-none max-sm:text-base" aria-label={`${fd.label} value`} />
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>

        <aside className="flex flex-col gap-4">
          <section className="rounded-xl border border-border bg-canvas p-3">
            <p className="mb-2 text-[12px] font-medium text-text-faint">Live sample</p>
            <div className="rounded-lg border border-border bg-surface p-3 shadow-card">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[14px] font-semibold">Employee</span>
                <Badge tone="accent">audited</Badge>
              </div>
              <div className="mb-3 flex flex-wrap gap-1.5">
                <OptionPill value="Active" />
                <OptionPill value="Pending" />
                <OptionPill value="Rejected" />
                <OptionPill value="On Leave" />
              </div>
              <Input placeholder="Search rows…" className="mb-3" readOnly />
              <div className="flex gap-2">
                <Button variant="primary">Save</Button>
                <Button>Cancel</Button>
              </div>
              <p className="mt-3 text-[13px] text-text-muted">Muted text reads like this. <span className="text-text-faint">Faint text for hints.</span></p>
            </div>
          </section>

          <section>
            <p className="mb-1.5 text-[12px] font-medium text-text-faint">Accent ramp the engine derives</p>
            <div className="flex overflow-hidden rounded-lg border border-border">
              {ACCENT_STEPS.map((s) => (
                <span key={s} title={`accent-${s} ${resolved.accentScale[s]}`} className="h-8 flex-1" style={{ background: resolved.accentScale[s] }} />
              ))}
            </div>
            <p className="mt-2 mb-1.5 text-[12px] font-medium text-text-faint">Neutral ramp, anchored to the background</p>
            <div className="flex overflow-hidden rounded-lg border border-border">
              {ACCENT_STEPS.map((s) => (
                <span key={s} title={`neutral-${s} ${resolved.neutralScale[s]}`} className="h-8 flex-1" style={{ background: resolved.neutralScale[s] }} />
              ))}
            </div>
          </section>

          <section>
            <p className="mb-1.5 text-[12px] font-medium text-text-faint">Contrast</p>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {checks.map((c) => {
                const ok = c.r !== null && c.r >= c.min;
                return (
                  <li key={c.label} className="flex items-center gap-2 px-2.5 py-2 text-[13px]">
                    {c.r === null ? <span className="h-4 w-4" /> : ok ? <Check size={14} className="text-success" /> : <AlertTriangle size={14} className="text-warning" />}
                    <span className="flex-1 text-text-muted">{c.label}</span>
                    <span className={cn("font-mono text-[12.5px] tnum", ok ? "text-text" : "text-warning")}>{c.r === null ? "n/a" : `${c.r.toFixed(2)}:1`}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        </aside>
      </div>
    </Dialog>
  );
}
