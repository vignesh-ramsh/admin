import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "../lib/cn";
import { copyText } from "../lib/hooks";

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Token-coloured JSON (keys, strings, numbers, literals) — engine colours only. */
export function highlightJson(src: string): string {
  return esc(src).replace(
    /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],])/g,
    (m, str, colon, bool) => {
      if (str) return colon ? `<span class="tok-key">${str.slice(0, -colon.length)}</span><span class="tok-punc">${colon}</span>` : `<span class="tok-str">${str}</span>`;
      if (bool) return `<span class="tok-bool">${m}</span>`;
      if (m === "null") return `<span class="tok-null">null</span>`;
      if (/^[{}[\],]$/.test(m)) return `<span class="tok-punc">${m}</span>`;
      return `<span class="tok-num">${m}</span>`;
    },
  );
}

export function CopyButton({ text, label = "Copy", className, onCopied }: { text: string; label?: string; className?: string; onCopied?: () => void }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async (e) => {
        e.stopPropagation();
        const ok = await copyText(text);
        if (ok) {
          setDone(true);
          onCopied?.();
          window.setTimeout(() => setDone(false), 1400);
        }
      }}
      className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-text-muted hover:bg-hover hover:text-text", className)}
    >
      {done ? <Check size={13} className="text-success" /> : <Copy size={13} />}
      {done ? "Copied" : label}
    </button>
  );
}

export function CodeBlock({ code, lang = "json", className, toolbar, maxH = "none" }: { code: string; lang?: "json" | "text"; className?: string; toolbar?: ReactNode; maxH?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-lg border border-border bg-sunken", className)}>
      <div className="flex items-center gap-2 border-b border-border px-2 py-1">
        <span className="pl-1 font-mono text-[11.5px] text-text-faint">{lang}</span>
        <div className="flex-1" />
        {toolbar}
        <CopyButton text={code} />
      </div>
      <pre className="scrollbar-thin overflow-auto p-3 font-mono text-[12.5px] leading-[1.6] text-text" style={{ maxHeight: maxH }}>
        {lang === "json" ? <code dangerouslySetInnerHTML={{ __html: highlightJson(code) }} /> : <code>{code}</code>}
      </pre>
    </div>
  );
}
