import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert, Loader2, Radio, RefreshCw, Webhook, Zap } from "lucide-react";
import { events as eventsApi } from "@/api/endpoints";
import { loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { EventRegistry, EventRow, HookRow } from "@/api/types";
import { cn } from "../../lib/cn";
import { plural } from "../../lib/format";
import { useLocalState, usePhone } from "../../lib/hooks";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { SearchInput, Select } from "../../ui/Inputs";
import { Tabs } from "../../ui/Tabs";
import { DataTable, EmptyState, KV, Mono, PageFrame, Section, TabsBar, Toolbar } from "../kit";

/* Everything registered that runs when something happens, in the process serving this page:
     table hooks   what runs when a row is saved or deleted (plugins' hooks/<Table>.py, via relay)
     events        the event bus (arc.events): who emits each event, who listens
     pushed        what delivers system.reload into a running process besides code
   It shows what is REGISTERED, not how often a handler ran: that only exists inside one process. */

type Tab = "hooks" | "events";

/** validate .. after_delete run inside the transaction and can veto it; the last two run after it and cannot. */
const INSIDE_TRANSACTION = new Set(["validate", "before_save", "after_save", "before_delete", "after_delete"]);
const hookKey = (h: HookRow) => `${h.table}/${h.event}/${h.position}`;

const ALL = "";
const matches = (text: string, q: string) => !q || text.toLowerCase().includes(q.toLowerCase());

export function EventsPage() {
  usePageCrumb(null, []);
  const phone = usePhone();
  const [tab, setTab] = useLocalState<Tab>("admin-events-tab", "hooks");
  const [q, setQ] = useState("");
  const [plugin, setPlugin] = useState(ALL);
  const [open, setOpen] = useState<EventRow | null>(null);
  const query = useQuery({ queryKey: keys.eventRegistry, queryFn: eventsApi.registry, staleTime: 30_000 });
  const data = query.data;

  const plugins = useMemo(() => pluginsOf(data), [data]);
  const hooks = useMemo(() => (data?.hooks ?? []).filter((h) => (!plugin || h.plugin === plugin) && matches(`${h.table} ${h.event} ${h.handler} ${h.plugin} ${h.file ?? ""}`, q)), [data, plugin, q]);
  const events = useMemo(
    () => (data?.events ?? []).filter((e) => (!plugin || e.plugin === plugin || e.subscribers.some((s) => s.plugin === plugin)) && matches(`${e.name} ${e.plugin ?? ""} ${e.doc ?? ""} ${e.subscribers.map((s) => `${s.plugin} ${s.handler}`).join(" ")}`, q)),
    [data, plugin, q],
  );

  const undeclared = data?.events.filter((e) => !e.declared).length ?? 0;
  const tiles = [
    { label: "Table hooks", value: data ? (data.hooks ? data.hooks.length : "—") : "—", sub: data?.hooks === null ? "relay is not enabled" : data ? plural(new Set(data.hooks?.map((h) => h.table)).size, "table") : "", icon: <Webhook size={15} /> },
    { label: "Events", value: data ? data.events.length : "—", sub: data ? `${data.events.filter((e) => e.declared).length} declared` : "", icon: <Radio size={15} /> },
    { label: "Subscribers", value: data ? data.events.reduce((n, e) => n + e.subscribers.length, 0) : "—", sub: "handlers on the event bus", icon: <Zap size={15} /> },
    { label: "Undeclared", value: data ? undeclared : "—", sub: undeclared ? "listened to, emitter unknown" : data ? "Every event has an owner" : "", warn: undeclared > 0, icon: <CircleAlert size={15} /> },
  ];

  const tilesEl = (
    <div className={cn(phone ? "scrollbar-none -mx-4 flex gap-3 overflow-x-auto px-4" : "grid grid-cols-2 gap-3 lg:grid-cols-4")}>
        {tiles.map((t) => (
          <div key={t.label} className="flex min-w-0 flex-col gap-1 max-sm:w-40 max-sm:shrink-0 rounded-xl border border-border bg-surface p-3.5 shadow-card">
            <span className="flex items-center gap-1.5 text-[12.5px] text-text-muted"><span className={cn(t.warn ? "text-warning" : "text-text-faint")}>{t.icon}</span>{t.label}</span>
            <span className="tnum text-[22px] font-semibold leading-tight">{t.value}</span>
            <span className="truncate text-[12px] text-text-faint">{t.sub}</span>
          </div>
        ))}
      </div>
  );

  return (
    <PageFrame
      title="Events"
      description="Everything registered that runs when something happens: table hooks, event-bus events and the signals that push a reload."
      actions={!phone && <Button variant="ghost" icon={<RefreshCw size={15} className={query.isFetching ? "animate-spin" : ""} />} onClick={() => void query.refetch()}>Refresh</Button>}
      lead={phone ? tilesEl : undefined}
      tabs={<TabsBar end={phone ? <IconButton label="Refresh" icon={<RefreshCw size={16} className={query.isFetching ? "animate-spin" : ""} />} onClick={() => void query.refetch()} /> : undefined}><Tabs value={tab} onChange={setTab} items={[{ value: "hooks", label: "Table hooks", count: data?.hooks?.length }, { value: "events", label: "Events", count: data?.events.length }]} /></TabsBar>}
    >
      {!phone && tilesEl}

      {query.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load what is registered" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{loadError(query.error)}</EmptyState>
      ) : query.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading…</p>
      ) : (
        <>
          <Toolbar right={<span>{tab === "hooks" ? plural(hooks.length, "hook") : plural(events.length, "event")}</span>} search={<SearchInput value={q} onChange={setQ} placeholder={tab === "hooks" ? "Search table, event, handler or file…" : "Search event, plugin or handler…"} className="w-44 sm:w-[320px]" />} filters={<><Select value={plugin} onChange={(e) => setPlugin(e.target.value)} aria-label="Plugin" className="w-[180px]">
              <option value={ALL}>All plugins</option>
              {plugins.map((p) => <option key={p} value={p}>{p}</option>)}</Select></>} active={plugin ? 1 : 0} onClear={() => setPlugin(ALL)} />
          {tab === "hooks" ? <HooksTab data={data!} rows={hooks} filtered={!!q || !!plugin} /> : <EventsTab rows={events} onOpen={setOpen} filtered={!!q || !!plugin} />}
          {tab === "events" && <PushedSection pushed={data!.pushed} />}
        </>
      )}
      {open && <EventDialog event={open} onClose={() => setOpen(null)} />}
    </PageFrame>
  );
}

/** Every plugin that registers a hook, emits an event or subscribes to one. */
function pluginsOf(data: EventRegistry | undefined): string[] {
  const names = new Set<string>();
  data?.hooks?.forEach((h) => names.add(h.plugin));
  data?.events.forEach((e) => {
    if (e.plugin) names.add(e.plugin);
    e.subscribers.forEach((s) => names.add(s.plugin));
  });
  return [...names].sort();
}

/* ================= table hooks ================= */

function HooksTab({ data, rows, filtered }: { data: EventRegistry; rows: HookRow[]; filtered: boolean }) {
  if (data.hooks === null) return <EmptyState icon={<Webhook size={20} />} title="Table hooks are not available">The relay plugin is not enabled on this server, or is too old to list its hooks.</EmptyState>;
  return (
    <>
      <DataTable
        label="Table hooks"
        rows={rows}
        rowKey={hookKey}
        defaultSort={{ key: "table", desc: false }}
        empty={<EmptyState icon={<Webhook size={20} />} title={filtered ? "No hook matches" : "No table hooks"}>{filtered ? "Try another search or plugin." : "No plugin has a hooks/<Table>.py file."}</EmptyState>}
        cols={[
          { key: "table", header: "Table", cell: (h) => <span className="font-mono text-[13px] font-medium">{h.table}</span>, sort: (a, b) => a.table.localeCompare(b.table) || a.event.localeCompare(b.event) || a.position - b.position },
          { key: "event", header: "Event", cell: (h) => <Badge tone={INSIDE_TRANSACTION.has(h.event) ? "accent" : "neutral"} title={INSIDE_TRANSACTION.has(h.event) ? "Runs inside the transaction; raising aborts the write" : "Runs after the transaction; cannot veto it"}>{h.event}</Badge> },
          { key: "pos", header: "Order", cell: (h) => <span className="tnum text-text-muted">{h.position}</span>, hide: "md" },
          { key: "handler", header: "Handler", cell: (h) => <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{h.handler}</span> },
          { key: "plugin", header: "Plugin", cell: (h) => <span className="text-text-muted">{h.plugin}</span>, sort: (a, b) => a.plugin.localeCompare(b.plugin) },
          { key: "source", header: "Source", cell: (h) => <span className="font-mono text-[12px] text-text-faint [overflow-wrap:anywhere]">{h.file ? `${h.file}:${h.line}` : "—"}</span>, hide: "lg" },
        ]}
        card={(h) => (
          <span className="flex min-w-0 flex-col gap-1">
            <span className="flex items-center gap-2"><span className="font-mono text-[13px] font-medium">{h.table}</span><Badge tone={INSIDE_TRANSACTION.has(h.event) ? "accent" : "neutral"}>{h.event}</Badge></span>
            <span className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{h.handler}</span>
            <span className="text-[12px] text-text-faint">{h.plugin}{h.file ? ` · ${h.file}:${h.line}` : ""}</span>
          </span>
        )}
      />
      <p className="text-[12.5px] text-text-faint">
        Order is the sequence the hooks of one table and event run in. The highlighted events run inside the transaction and can veto it by raising; <Mono>after_commit</Mono> and <Mono>on_rollback</Mono> run after it and cannot.
      </p>
    </>
  );
}

/* ================= events ================= */

function EventsTab({ rows, onOpen, filtered }: { rows: EventRow[]; onOpen: (e: EventRow) => void; filtered: boolean }) {
  return (
    <DataTable
      label="Events"
      rows={rows}
      rowKey={(e) => e.name}
      onOpen={onOpen}
      defaultSort={{ key: "name", desc: false }}
      empty={<EmptyState icon={<Radio size={20} />} title={filtered ? "No event matches" : "No events"}>{filtered ? "Try another search or plugin." : "Nothing is declared or subscribed on the event bus."}</EmptyState>}
      cols={[
        { key: "name", header: "Event", className: "max-w-[320px]", cell: (e) => <span className="block min-w-0"><span className="block truncate font-mono text-[13px] font-medium">{e.name}</span>{e.doc && <span className="block truncate text-[12.5px] text-text-faint">{e.doc}</span>}</span>, sort: (a, b) => a.name.localeCompare(b.name) },
        { key: "from", header: "Emitted by", cell: (e) => (e.declared ? <span className="text-text-muted">{e.plugin}</span> : <Badge tone="warning" title="Somebody listens to this name but no plugin declared that it emits it">undeclared</Badge>), sort: (a, b) => (a.plugin ?? "").localeCompare(b.plugin ?? "") },
        { key: "payload", header: "Payload", cell: (e) => (e.payload.length ? <span className="font-mono text-[12px] text-text-muted">{e.payload.join(", ")}</span> : <span className="text-text-faint">—</span>), hide: "lg" },
        { key: "subs", header: "Subscribers", cell: (e) => (e.subscribers.length ? <span className="tnum">{e.subscribers.length}</span> : <span className="text-text-faint">none</span>), sort: (a, b) => a.subscribers.length - b.subscribers.length },
      ]}
      card={(e) => (
        <span className="flex min-w-0 flex-col gap-1">
          <span className="font-mono text-[13px] font-medium [overflow-wrap:anywhere]">{e.name}</span>
          {e.doc && <span className="text-[12.5px] text-text-muted">{e.doc}</span>}
          <span className="text-[12px] text-text-faint">{e.declared ? `emitted by ${e.plugin}` : "undeclared"} · {plural(e.subscribers.length, "subscriber")}</span>
        </span>
      )}
    />
  );
}

function EventDialog({ event, onClose }: { event: EventRow; onClose: () => void }) {
  return (
    <Dialog title={<span className="font-mono">{event.name}</span>} description={event.doc ?? "No description: nobody declared this event."} icon={<Radio size={16} />} onClose={onClose} size="md">
      <KV
        items={[
          ["Emitted by", event.declared ? event.plugin : <Badge tone="warning">undeclared</Badge>],
          ["Payload", event.payload.length ? <span className="font-mono text-[12.5px]">{event.payload.join(", ")}</span> : <span className="text-text-faint">none declared</span>],
          [
            "Subscribers",
            event.subscribers.length ? (
              <ul className="flex flex-col gap-1">
                {event.subscribers.map((s, i) => <li key={i}><span className="text-text-muted">{s.plugin}</span> <Mono>{s.handler}</Mono></li>)}
              </ul>
            ) : <span className="text-text-faint">none</span>,
          ],
        ]}
      />
    </Dialog>
  );
}

function PushedSection({ pushed }: { pushed: EventRegistry["pushed"] }) {
  return (
    <Section title="Pushed signals" description={`What delivers ${pushed.event} into a running gateway or lineup process, besides code that emits it.`}>
      <div className="rounded-xl border border-border bg-surface p-4 shadow-card">
        <KV
          items={[
            ["OS signal", pushed.signal ? <span><Mono>{pushed.signal}</Mono> sent by <Mono>{pushed.sent_by}</Mono> becomes <Mono>{pushed.event}</Mono></span> : <span className="text-text-faint">None on this platform: processes reload by polling only.</span>],
            ["Polled stamps", pushed.stamps.length ? <span className="flex flex-wrap gap-1.5">{pushed.stamps.map((s) => <Badge key={s}>{s}</Badge>)}</span> : <span className="text-text-faint">none</span>],
          ]}
        />
        <p className="mt-3 text-[12.5px] text-text-faint">A change in a polled stamp fires {pushed.event} within a few seconds, so a reload reaches processes the signal cannot.</p>
      </div>
    </Section>
  );
}
