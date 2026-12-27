import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Eraser, Info, ListFilter, Loader2, X } from "lucide-react";
import { cn } from "../lib/cn";
import { formatNumber, initials, plural, relativeTime } from "../lib/format";
import { usePhone } from "../lib/hooks";
import { sideWheel } from "../lib/sideWheel";
import { Button, IconButton } from "../ui/Button";
import { Checkbox, Input } from "../ui/Inputs";
import { Dialog, MaximizeButton } from "../ui/Dialog";
import type { Tone } from "../ui/Badge";
import { Popover } from "../ui/Popover";

/* The building blocks every list screen shares, so Users, Sessions,
   Trash and the rest read as one product: a page header, filter cards
   with counts, a table that turns into cards on phones, a floating bulk
   bar and a typed confirm. */

/** A page's title and what it is for. On a phone the description hides behind an (i) pill beside the title, and a
 *  tap on the pill shows it as a tooltip. */
export function PageTitle({ title, description, descriptionClass = "text-[13.5px]" }: { title: ReactNode; description?: ReactNode; descriptionClass?: string }) {
  const phone = usePhone();
  const [pill, setPill] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <h1 className="text-[22px] font-semibold tracking-[-0.015em]">{title}</h1>
        {phone && description && (
          <button ref={setPill} type="button" aria-label="About this page" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-strong text-text-muted transition-colors", open && "bg-active text-text")}>
            <Info size={13} />
          </button>
        )}
      </div>
      {description && !phone && <p className={cn("mt-1 max-w-2xl text-text-muted", descriptionClass)}>{description}</p>}
      {phone && description && (
        <Popover anchor={pill} open={open} onClose={() => setOpen(false)} sheetOnPhone={false} width={Math.min(300, window.innerWidth - 32)} className="px-3 py-2.5 text-[13px] leading-snug text-text-muted">
          {description}
        </Popover>
      )}
    </div>
  );
}

/** The row under a page header that holds its tabs. `end` sits at the right end of the same row. */
export function TabsBar({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="-mt-2 flex items-center gap-2 border-b border-border">
      <div className="min-w-0 flex-1">{children}</div>
      {end && <span className="shrink-0 pb-1">{end}</span>}
    </div>
  );
}

export function PageFrame({ title, description, actions, children, tabs, lead, width = "max-w-7xl" }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; tabs?: ReactNode; /** Shown right under the header, above the tabs (used on a phone). */ lead?: ReactNode; width?: string }) {
  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
      <div className={cn("mx-auto flex w-full flex-col gap-5 p-4 pb-24 sm:p-6 sm:pb-24 lg:px-8", width)}>
        <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <PageTitle title={title} description={description} />
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
        {lead}
        {tabs}
        {children}
      </div>
    </div>
  );
}

/** A list page's search and filters, with its filter cards (`StatFilter`) in a row of their own under them. On a phone
 *  a Filter button sits beside the search: it opens a sheet with `filters` and shows how many are set, and `right` is
 *  dropped unless `rightOnPhone` puts it into that sheet. */
export function Toolbar({ children, right, search, cards, filters, active = 0, onClear, rightOnPhone }: {
  children?: ReactNode;
  right?: ReactNode;
  search?: ReactNode;
  cards?: ReactNode;
  /** Extra filters (dropdowns, switches): inline on a wide screen, in the Filter sheet on a phone. */
  filters?: ReactNode;
  /** How many of `filters` are set, for the Filter button's badge. */
  active?: number;
  onClear?: () => void;
  rightOnPhone?: boolean;
}) {
  const phone = usePhone();
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  if (!phone) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {search}
          {filters}
          {children}
          {right && <div className="ml-auto flex items-center gap-2 text-[12.5px] text-text-faint">{right}</div>}
        </div>
        {cards}
      </div>
    );
  }
  const sheet = filters || (rightOnPhone && right);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        {search && <div className="min-w-0 flex-1 [&>*]:w-full!">{search}</div>}
        {sheet && (
          <FilterButton btnRef={setBtn} active={active} open={open} onClick={() => setOpen((v) => !v)} />
        )}
        {children}
      </div>
      {cards}
      {sheet && (
        <Popover anchor={btn} open={open} onClose={() => setOpen(false)} title="Filters" className="p-4" sheetClassName="px-4 pb-5 pt-1">
          <div className="flex flex-col gap-3 [&_select]:w-full!">
            {filters}
            {rightOnPhone && right && <div className="flex items-center text-[13.5px] text-text-muted">{right}</div>}
          </div>
          {onClear && active > 0 && (
            <Button variant="ghost" icon={<Eraser size={15} />} onClick={() => { onClear(); setOpen(false); }} className="mt-4 w-full">Clear filters</Button>
          )}
        </Popover>
      )}
    </div>
  );
}

/** The phone's square Filter button, with a badge for how many filters are set. */
export function FilterButton({ btnRef, active, open, onClick }: { btnRef: (el: HTMLButtonElement | null) => void; active: number; open: boolean; onClick: () => void }) {
  return (
    <button ref={btnRef} type="button" aria-label={active ? `Filters, ${active} set` : "Filters"} aria-expanded={open} onClick={onClick} className={cn("relative flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-surface shadow-card transition-colors active:bg-active", active ? "border-accent-500 text-accent-700 dark:text-accent-300" : "border-border-strong text-text-muted")}>
      <ListFilter size={17} />
      {active > 0 && <span className="tnum absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent-action px-1 text-[11px] font-semibold text-accent-fg">{active}</span>}
    </button>
  );
}

/** A "Clear ended" / "Clear old" action: a labelled button on a wide screen, an eraser icon (with a count) on a phone. */
export function PurgeButton({ label, count, disabled, onClick }: { label: string; count?: number; disabled?: boolean; onClick: () => void }) {
  const phone = usePhone();
  if (!phone) return <Button icon={<Eraser size={14} />} disabled={disabled} onClick={onClick}>{label}{count ? ` (${count})` : ""}</Button>;
  return (
    <span className="relative">
      <IconButton label={count ? `${label} (${count})` : label} icon={<Eraser size={17} />} disabled={disabled} onClick={onClick} className="border border-border-strong bg-surface shadow-card" />
      {!disabled && count ? <span className="tnum pointer-events-none absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-text-muted px-1 text-[11px] font-semibold text-surface">{count}</span> : null}
    </span>
  );
}

/** The nearest ancestor that scrolls up and down: where "near the end of the list" is measured. */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) if (/(auto|scroll|overlay)/.test(getComputedStyle(n).overflowY)) return n;
  return null;
}

/** The end of a list that loads its next page by itself: when the end comes within a screen of view the next page is
 *  fetched, and the list shows "Showing N of M" while more is coming. A failed load stops the loop and offers
 *  "Try again", so a broken request is not repeated without end. */
export function InfiniteFooter({ query, count, total, as: Tag = "div", className }: {
  query: { hasNextPage: boolean; isFetchingNextPage: boolean; isFetchNextPageError: boolean; fetchNextPage: () => unknown };
  /** Rows loaded so far, and how many match in all, for the "Showing N of M" line. */
  count?: number;
  total?: number | null;
  as?: "div" | "li";
  className?: string;
}) {
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError } = query;
  const end = useRef<HTMLDivElement>(null);
  const more = useRef(query.fetchNextPage);
  more.current = query.fetchNextPage;
  // Watched again after every page, so a page that still leaves the end in view asks for the next one.
  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage || isFetchNextPageError || !end.current) return;
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) void more.current(); }, { root: scrollParent(end.current), rootMargin: "320px 0px" });
    io.observe(end.current);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, count]);
  if (!hasNextPage && !isFetchingNextPage) return null;
  return (
    <Tag className={cn("flex min-h-10 items-center justify-center gap-2 py-2 text-[12.5px] text-text-faint", className)}>
      <div ref={end} aria-hidden="true" className="h-px w-px" />
      {isFetchNextPageError ? (
        <>
          <span className="text-danger">Could not load more.</span>
          <Button size="xs" onClick={() => void query.fetchNextPage()}>Try again</Button>
        </>
      ) : (
        <span role="status" className="flex items-center gap-2 tnum">
          <Loader2 size={13} className={cn("shrink-0", isFetchingNextPage ? "animate-spin" : "opacity-40")} />
          {count !== undefined && total != null ? `Showing ${count.toLocaleString()} of ${total.toLocaleString()}` : isFetchingNextPage ? "Loading more…" : "Scroll for more"}
        </span>
      )}
    </Tag>
  );
}

/** One row of small cards that scrolls sideways, by touch, trackpad or mouse wheel, when they do not all fit. */
function CardRow({ children, ...props }: { children: ReactNode; role?: string; "aria-label"?: string }) {
  // The padding leaves room for the cards' shadow and focus ring; on a phone the row runs to the screen's edges.
  return <div ref={sideWheel} {...props} className="scrollbar-none -mx-1 -my-1 flex gap-2 overflow-x-auto p-1 max-sm:-mx-4 max-sm:px-4">{children}</div>;
}

const CARD = "flex min-w-[104px] max-w-[240px] shrink-0 flex-col rounded-lg border bg-surface px-3 py-1.5 text-left shadow-card transition-colors";
const CARD_LABEL = "flex items-center gap-1.5 whitespace-nowrap text-[12px] text-text-muted";
const CARD_VALUE = "tnum text-[16px] font-semibold leading-6";

/** A list's filter as small cards: how many rows are in each state, and a click shows only those. */
export function StatFilter<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number; tone?: Tone }[]; label: string }) {
  return (
    <CardRow role="radiogroup" aria-label={label}>
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button key={it.value} type="button" role="radio" aria-checked={on} onClick={() => onChange(it.value)} className={cn(CARD, on ? "border-accent-500 bg-selected" : "border-border hover:border-border-strong")}>
            <span className={cn(CARD_LABEL, on && "text-text")}>{it.tone && <span className={cn("h-1.5 w-1.5 rounded-full", DOT[it.tone])} />}{it.label}</span>
            <span className={CARD_VALUE}>{it.count === undefined ? "—" : formatNumber(it.count)}</span>
          </button>
        );
      })}
    </CardRow>
  );
}

export interface StatTile { label: string; value: ReactNode; sub?: ReactNode; icon: ReactNode; tone?: Tone; onClick?: () => void }

/** A page's key figures, in the same small cards. One with `onClick` opens what it is about. */
export function StatTiles({ items }: { items: StatTile[] }) {
  return (
    <CardRow>
      {items.map((t) => {
        const body = (
          <>
            <span className={CARD_LABEL}><span className={t.tone ? TXT[t.tone] : "text-text-faint"}>{t.icon}</span>{t.label}</span>
            <span className="flex items-baseline gap-2">
              <span className={cn(CARD_VALUE, "shrink-0 whitespace-nowrap", t.tone === "danger" && "text-danger")}>{t.value}</span>
              {t.sub && <span className="min-w-0 truncate text-[12px] text-text-faint">{t.sub}</span>}
            </span>
          </>
        );
        return t.onClick
          ? <button key={t.label} type="button" onClick={t.onClick} className={cn(CARD, "border-border hover:border-border-strong")}>{body}</button>
          : <div key={t.label} className={cn(CARD, "border-border")}>{body}</div>;
      })}
    </CardRow>
  );
}

export function FilterPills<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number; tone?: Tone }[]; label: string }) {
  return (
    <div ref={sideWheel} role="radiogroup" aria-label={label} className="scrollbar-none -mx-1 flex max-w-full items-center gap-1 overflow-x-auto px-1">
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button key={it.value} type="button" role="radio" aria-checked={on} onClick={() => onChange(it.value)} className={cn("flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors max-sm:h-9", on ? "border-accent-500 bg-selected text-text" : "border-border text-text-muted hover:bg-hover hover:text-text")}>
            {it.tone && <span className={cn("h-1.5 w-1.5 rounded-full", DOT[it.tone])} />}
            {it.label}
            {it.count !== undefined && <span className={cn("tnum text-[12px]", on ? "text-text-muted" : "text-text-faint")}>{it.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export const DOT: Record<Tone, string> = { neutral: "bg-text-faint", accent: "bg-accent-action", success: "bg-success", warning: "bg-warning", danger: "bg-danger", info: "bg-info" };
const TXT: Record<Tone, string> = { neutral: "text-text-muted", accent: "text-accent-700 dark:text-accent-300", success: "text-success", warning: "text-warning", danger: "text-danger", info: "text-info" };

export function Status({ tone, children, pulse, className }: { tone: Tone; children: ReactNode; pulse?: boolean; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-medium", TXT[tone], className)}>
      <span className="relative flex h-1.5 w-1.5">
        {pulse && <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-60", DOT[tone])} />}
        <span className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", DOT[tone])} />
      </span>
      {children}
    </span>
  );
}

const AV = ["bg-selected text-accent-700 dark:text-accent-300", "bg-info-bg text-info", "bg-success-bg text-success", "bg-warning-bg text-warning", "bg-active text-text-muted"];
export function Avatar({ name, size = 28, className }: { name: string; size?: number; className?: string }) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.38 }} className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", AV[h % AV.length], className)}>
      {initials(name)}
    </span>
  );
}

/** "in 3 days" / "2 hours ago" */
export const rel = (v: string | null | undefined, never = "Never") => (v ? relativeTime(v).replace(/^(.*) from now$/, "in $1") : never);

export interface Col<T> {
  key: string;
  header: ReactNode;
  cell: (r: T) => ReactNode;
  sort?: (a: T, b: T) => number;
  hide?: "md" | "lg" | "xl";
  align?: "right";
  className?: string;
}

const HIDE = { md: "max-md:hidden", lg: "max-lg:hidden", xl: "max-xl:hidden" };

export function DataTable<T>({
  rows, cols, rowKey, onOpen, active, selected, onSelected, selectable, whyNot, card, empty, defaultSort, label, rowClassName, compact,
}: {
  rows: T[];
  cols: Col<T>[];
  rowKey: (r: T) => string;
  onOpen?: (r: T) => void;
  active?: string | null;
  selected?: Set<string>;
  onSelected?: (s: Set<string>) => void;
  /** Rows that can be ticked (default: all). The others get no checkbox and "select all" skips them. */
  selectable?: (r: T) => boolean;
  /** For a row `selectable` refuses: why, shown on a dimmed checkbox so an empty cell does not read as a bug. */
  whyNot?: (r: T) => string | undefined;
  card: (r: T) => ReactNode;
  empty: ReactNode;
  defaultSort?: { key: string; desc: boolean };
  label: string;
  rowClassName?: (r: T) => string | undefined;
  /** Lower rows, for a long list of one-line rows. */
  compact?: boolean;
}) {
  const phone = usePhone();
  const [sort, setSort] = useState(defaultSort ?? null);
  const sorted = useMemo(() => {
    const c = sort && cols.find((x) => x.key === sort.key);
    if (!c?.sort) return rows;
    const out = rows.slice().sort(c.sort);
    return sort!.desc ? out.reverse() : out;
  }, [rows, cols, sort]);
  const sel = selected && onSelected;
  const canTick = (r: T) => !selectable || selectable(r);
  const tickable = sel ? rows.filter(canTick) : [];
  const all = sel && tickable.length > 0 && tickable.every((r) => selected!.has(rowKey(r)));
  const some = sel && tickable.some((r) => selected!.has(rowKey(r)));
  const toggle = (k: string) => {
    if (!sel) return;
    const n = new Set(selected);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    onSelected!(n);
  };

  if (!rows.length) return <>{empty}</>;

  if (phone) {
    return (
      <>
      {/* Only once a card is ticked: a bar of its own above every list would be clutter for people who never select. */}
      {sel && tickable.length > 0 && some && (
        <div className="mb-2 flex items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2.5 text-[13px] shadow-card">
          <Checkbox checked={!!all} indeterminate={!all && !!some} onChange={() => onSelected!(all ? new Set() : new Set(tickable.map(rowKey)))} label="Select all" />
          <button type="button" className="flex-1 text-left font-medium" onClick={() => onSelected!(all ? new Set() : new Set(tickable.map(rowKey)))}>Select all</button>
          <span className="tnum text-text-faint">{selected!.size > 0 ? `${formatNumber(selected!.size)} of ${formatNumber(tickable.length)}` : `${formatNumber(tickable.length)} loaded`}</span>
        </div>
      )}
      <ul aria-label={label} className={cn("flex flex-col", compact ? "gap-1.5" : "gap-2")}>
        {sorted.map((r) => {
          const k = rowKey(r);
          return (
            <li key={k} className={cn("flex items-stretch gap-1 rounded-xl border bg-surface shadow-card", active === k ? "border-accent-500" : "border-border")}>
              {sel && canTick(r) && <span className="flex items-start pl-3 pt-3.5"><Checkbox checked={selected!.has(k)} onChange={() => toggle(k)} label="Select" /></span>}
              <button type="button" onClick={() => onOpen?.(r)} className={cn("min-w-0 flex-1 text-left", compact ? "px-3 py-1.5" : "p-3")}>{card(r)}</button>
            </li>
          );
        })}
      </ul>
      </>
    );
  }

  return (
    <div className="overflow-clip rounded-xl border border-border bg-surface shadow-card">
      <table aria-label={label} className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-border">
            {sel && (
              <th className="sticky top-0 z-10 w-10 bg-surface pl-3.5 text-left">
                {tickable.length > 0 && <Checkbox checked={!!all} indeterminate={!all && !!some} onChange={() => onSelected!(all ? new Set() : new Set(tickable.map(rowKey)))} label="Select all" />}
              </th>
            )}
            {cols.map((c) => {
              const on = sort?.key === c.key;
              return (
                <th key={c.key} scope="col" aria-sort={on ? (sort!.desc ? "descending" : "ascending") : undefined} className={cn("sticky top-0 z-10 bg-surface px-3.5 text-left whitespace-nowrap text-[12.5px] font-medium text-text-faint", compact ? "h-8" : "h-10", c.hide && HIDE[c.hide], c.align === "right" && "text-right", c.className)}>
                  {c.sort ? (
                    <button type="button" onClick={() => setSort(on ? (sort!.desc ? null : { key: c.key, desc: true }) : { key: c.key, desc: false })} className={cn("-mx-1 inline-flex items-center gap-1 rounded px-1 hover:text-text", on && "text-text")}>
                      {c.header}
                      {on && (sort!.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
                    </button>
                  ) : c.header}
                </th>
              );
            })}
            {onOpen && <th className="sticky top-0 z-10 w-8 bg-surface" aria-hidden="true" />}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const k = rowKey(r);
            const on = active === k;
            return (
              <tr
                key={k}
                tabIndex={onOpen ? 0 : undefined}
                onClick={(e) => { if (!(e.target as HTMLElement).closest("button,a,input,label")) onOpen?.(r); }}
                onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen?.(r); }}
                className={cn("group border-b border-border outline-none last:border-0 focus-visible:bg-hover", onOpen && "cursor-pointer hover:bg-hover", on && "bg-selected hover:bg-selected", selected?.has(k) && !on && "bg-selected/60", rowClassName?.(r))}
              >
                {sel && (
                  <td className="w-10 pl-3.5">
                    {canTick(r) ? <Checkbox checked={selected!.has(k)} onChange={() => toggle(k)} label="Select row" /> : whyNot?.(r) && (
                      <span role="checkbox" aria-checked="false" aria-disabled="true" aria-label={whyNot(r)} title={whyNot(r)} className="inline-flex h-4 w-4 cursor-not-allowed rounded-[4px] border border-dashed border-border-strong opacity-50" />
                    )}
                  </td>
                )}
                {cols.map((c) => (
                  <td key={c.key} className={cn("px-3.5 align-middle", compact ? "h-9" : "h-[52px]", c.hide && HIDE[c.hide], c.align === "right" && "text-right", c.className)}>{c.cell(r)}</td>
                ))}
                {onOpen && <td className="w-8 pr-2 text-text-faint"><ChevronRight size={15} className="opacity-0 transition-opacity group-hover:opacity-100" /></td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  if (!count) return null;
  return (
    <div className="fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100%-24px)] -translate-x-1/2 animate-slide-up items-center gap-1 rounded-xl border border-border bg-surface p-1.5 shadow-float max-sm:bottom-3">
      <span className="px-2 text-[13px] font-medium tnum">{count} selected</span>
      <span className="mx-1 h-5 w-px bg-border" />
      {children}
      <IconButton size="xs" label="Clear selection" icon={<X size={14} />} onClick={onClear} />
    </div>
  );
}

/** The choice a bulk confirmation offers when more rows match than were selected: run the action on every one of
 *  them, loaded or not. Off by default, so a confirmation always starts at exactly what was ticked. */
export function MatchingOption({ checked, onChange, children, note }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; note?: ReactNode }) {
  return (
    <div role="presentation" onClick={() => onChange(!checked)} className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-[13px] text-text", checked ? "border-accent-500 bg-selected" : "border-border hover:border-border-strong")}>
      <Checkbox checked={checked} onChange={onChange} label="Apply to every matching row" className="mt-0.5" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium">{children}</span>
        {note && <span className="text-[12.5px] text-text-muted">{note}</span>}
      </span>
    </div>
  );
}

/** "Are you sure?" for a bulk action. It starts at the rows that were selected; when more rows match the list,
 *  an extra checkbox switches it to all of them (with their count), and the wording, the button and the typed
 *  confirmation follow. `onConfirm(true)` means "every matching row, not only the selected ones". */
export function BulkConfirm({ verb, noun, count, matching, danger, icon, typeAbove = 100, busy, children, onConfirm, onClose }: {
  verb: string;
  noun: string;
  /** Rows selected. */
  count: number;
  /** Rows that match the list's filter in all, when the server can act on them; the option shows only if it is more than `count`. */
  matching?: number | null;
  danger?: boolean;
  icon?: ReactNode;
  /** A destructive run over more rows than this asks for the count to be typed. */
  typeAbove?: number;
  busy?: boolean;
  children?: ReactNode;
  onConfirm: (everyMatching: boolean) => void;
  onClose: () => void;
}) {
  const [every, setEvery] = useState(false);
  const offer = matching != null && matching > count;
  const all = every && offer;
  const n = all ? matching! : count;
  const lower = verb.charAt(0).toLowerCase() + verb.slice(1);
  return (
    <Confirm
      title={`${verb} ${plural(n, noun)}?`}
      icon={icon}
      confirm={busy ? "Working…" : `${verb} ${plural(n, noun)}`}
      danger={danger}
      typeToConfirm={danger && n > typeAbove ? String(n) : undefined}
      onConfirm={() => onConfirm(all)}
      onClose={onClose}
    >
      <p>
        Are you sure you want to {lower}{" "}
        {all ? <>all <strong className="text-text">{plural(n, noun)}</strong> in this list, including those not loaded</> : <>the <strong className="text-text">{plural(n, noun)}</strong> you selected</>}?
      </p>
      {children}
      {offer && (
        <MatchingOption checked={every} onChange={setEvery} note="Includes rows that are not loaded on this page. The filter is checked again as it runs.">
          {verb} all {plural(matching!, "matching " + noun, "matching " + noun + "s")}
        </MatchingOption>
      )}
    </Confirm>
  );
}

export function EmptyState({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-strong px-6 py-12 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-sunken text-text-faint">{icon}</span>
      <p className="text-[14px] font-semibold">{title}</p>
      {children && <p className="max-w-sm text-[13px] text-text-muted">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Confirm({ title, icon, children, confirm, danger, typeToConfirm, onConfirm, onClose }: { title: string; icon?: ReactNode; children: ReactNode; confirm: string; danger?: boolean; typeToConfirm?: string; onConfirm: () => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const ok = !typeToConfirm || typed === typeToConfirm;
  return (
    <Dialog title={title} icon={icon} onClose={onClose} size="sm" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant={danger ? "danger" : "primary"} disabled={!ok} onClick={onConfirm}>{confirm}</Button></>}>
      <form className="flex flex-col gap-3 text-[13px] text-text-muted" onSubmit={(e) => { e.preventDefault(); if (ok) onConfirm(); }}>
        {children}
        {typeToConfirm && (
          <label className="flex flex-col gap-1 text-text">Type <span className="font-mono font-medium">{typeToConfirm}</span> to confirm<Input mono autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
        )}
      </form>
    </Dialog>
  );
}

/** Sheet content: sticky header, scrolling body, optional sticky footer. */
export function SheetFrame({ title, subtitle, leading, actions, onClose, children, footer, tabs }: { title: ReactNode; subtitle?: ReactNode; leading?: ReactNode; actions?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; tabs?: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-border">
        <div className="flex items-start gap-3 px-4 pt-4 pb-3 sm:px-5">
          {leading}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[16px] font-semibold">{title}</h2>
            {subtitle && <div className="mt-0.5 text-[12.5px] text-text-faint">{subtitle}</div>}
          </div>
          <div className="-mr-1.5 flex shrink-0 items-center gap-1">
            {actions}
            <MaximizeButton />
            <IconButton label="Close (Esc)" icon={<X size={16} />} onClick={onClose} />
          </div>
        </div>
        {tabs && <div className="px-3 sm:px-4">{tabs}</div>}
      </header>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer && <footer className="flex items-center gap-2 border-t border-border bg-surface px-4 py-3 sm:px-5">{footer}</footer>}
    </div>
  );
}

export function KV({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-[minmax(96px,auto)_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[13px]", className)}>
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-text-faint">{k}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Section({ title, description, children, aside, className }: { title: ReactNode; description?: ReactNode; children: ReactNode; aside?: ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-3", className)}>
      <div className="flex items-end justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold">{title}</h3>
          {description && <p className="mt-0.5 text-[12.5px] text-text-faint">{description}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Meter({ value, tone = "accent", className }: { value: number; tone?: Tone; className?: string }) {
  return (
    <span className={cn("block h-1.5 overflow-hidden rounded-full bg-active", className)} role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <span className={cn("block h-full rounded-full transition-[width] duration-500", DOT[tone])} style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
    </span>
  );
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <code className={cn("rounded bg-sunken px-1.5 py-0.5 font-mono text-[12px] text-text", className)}>{children}</code>;
}
