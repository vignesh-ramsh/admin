import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, ChevronsLeft, ChevronsRight, Command, HelpCircle, LogOut, Menu, Palette, Search, X } from "lucide-react";
import { useTheme } from "@/theme/ThemeContext";
import { cn } from "../lib/cn";
import { isEditableTarget, useBelowXl, useLocalState, usePhone, useMediaQuery } from "../lib/hooks";
import { initials } from "../lib/format";
import { useAuth } from "../auth/AuthContext";
import { ARC_LOGO, useBranding } from "../branding/BrandingContext";
import { useWorkspace, type Page } from "../data/workspace";
import { IconButton, Kbd } from "../ui/Button";
import { MenuItem, MenuSep, Popover } from "../ui/Popover";
import { NAV, navGroupOf, navItem } from "./nav";
import { useCrumbSlot } from "./crumbs";
import { CommandPalette } from "./CommandPalette";
import { ThemeMenu } from "./ThemeMenu";
import { ThemeStudio } from "./ThemeStudio";
import { ShortcutsDialog } from "./Shortcuts";
import { OPEN_THEME_STUDIO } from "../pages/system/Settings";
import { useNavBadges } from "./badges";

export function AppShell({ children }: { children: ReactNode }) {
  const { page, go } = useWorkspace();
  const { presetName } = useTheme();
  const tablet = useMediaQuery("(max-width: 767px)");
  const belowXl = useBelowXl();
  const phone = usePhone();
  // User's own choice wins; otherwise expanded on wide screens, a rail below 1280.
  const [railPref, setRailPref] = useLocalState<boolean | null>("proto-rail", null);
  const rail = railPref ?? belowXl;
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [studio, setStudio] = useState(false);
  const [help, setHelp] = useState(false);
  const themeBtn = useRef<HTMLButtonElement>(null);
  const gPressed = useRef(0);
  const closeFrom = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => setDrawer(false), [page]);
  // On a small screen, a swipe to the right on a part of the page that does nothing with it opens the drawer.
  useEffect(() => {
    if (!tablet || drawer) return;
    let from: { x: number; y: number; t: number } | null = null;
    const blocked = (el: Element | null): boolean => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (n.matches("input, textarea, select, [contenteditable='true'], [role='grid'], [role='slider'], [role='dialog'], [aria-modal='true'], [data-no-swipe]")) return true;
        if (n instanceof HTMLElement && n.scrollWidth > n.clientWidth + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowX)) return true;
      }
      return false;
    };
    const down = (e: TouchEvent) => { from = e.touches.length === 1 && !blocked(e.target as Element | null) ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null; };
    const up = (e: TouchEvent) => {
      const s = from;
      from = null;
      if (!s) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - s.x, dy = t.clientY - s.y;
      if (dx > 70 && Math.abs(dy) < dx * 0.5 && Date.now() - s.t < 800 && window.getSelection()?.isCollapsed !== false) setDrawer(true);
    };
    const cancel = () => { from = null; };
    document.addEventListener("touchstart", down, { passive: true });
    document.addEventListener("touchend", up, { passive: true });
    document.addEventListener("touchcancel", cancel, { passive: true });
    return () => { document.removeEventListener("touchstart", down); document.removeEventListener("touchend", up); document.removeEventListener("touchcancel", cancel); };
  }, [tablet, drawer]);
  useEffect(() => {
    const open = () => setStudio(true);
    window.addEventListener(OPEN_THEME_STUDIO, open);
    return () => window.removeEventListener(OPEN_THEME_STUDIO, open);
  }, []);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
        return;
      }
      if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setRailPref(!rail);
        return;
      }
      if (mod || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true']")) return;
      if (e.key === "?") {
        e.preventDefault();
        setHelp(true);
      } else if (e.key === "t") {
        e.preventDefault();
        setThemeOpen(true);
      } else if (e.key === "g") {
        gPressed.current = Date.now();
      } else if (Date.now() - gPressed.current < 900) {
        const map: Record<string, Page> = { d: "data", s: "schema", o: "overview", u: "users", i: "data-jobs", r: "roles", k: "access-keys", f: "files", j: "jobs", e: "events" };
        if (map[e.key]) {
          e.preventDefault();
          go(map[e.key]);
        }
        gPressed.current = 0;
      }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [go, rail, setRailPref]);

  const sidebar = (mode: "rail" | "full") => (
    <Sidebar
      mode={mode}
      onToggle={() => (tablet ? setDrawer(false) : setRailPref(!rail))}
      onTheme={() => setStudio(true)}
      onHelp={() => setHelp(true)}
      closeLabel={tablet ? "Close navigation" : undefined}
    />
  );

  return (
    <div className="flex h-full overflow-hidden bg-canvas">
      {!tablet && <aside className={cn("relative z-20 flex shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200", rail ? "w-[60px]" : "w-[244px]")}>{sidebar(rail ? "rail" : "full")}</aside>}
      {tablet && drawer && (
        <div className="fixed inset-0 z-[75] flex" onTouchStart={(e) => { closeFrom.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }} onTouchEnd={(e) => {
          const f = closeFrom.current;
          closeFrom.current = null;
          const t = e.changedTouches[0];
          if (f && t && f.x - t.clientX > 60 && Math.abs(t.clientY - f.y) < (f.x - t.clientX) * 0.6) setDrawer(false);
        }}>
          <div className="absolute inset-0 animate-fade-in bg-overlay" onClick={() => setDrawer(false)} />
          <aside className="relative flex w-[284px] max-w-[86vw] animate-sheet-right flex-col border-r border-border bg-surface shadow-float">
            {sidebar("full")}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-border bg-surface/80 px-3 backdrop-blur-md sm:px-4">
          {tablet && <IconButton label="Open navigation" icon={<Menu size={18} />} onClick={() => setDrawer(true)} />}
          <Breadcrumbs page={page} />
          <div className="flex-1" />
          {phone ? (
            <IconButton label="Search (⌘K)" icon={<Search size={17} />} onClick={() => setPalette(true)} />
          ) : (
            <button
              type="button"
              onClick={() => setPalette(true)}
              className="group flex h-8 w-[min(34vw,340px)] items-center gap-2 rounded-lg border border-border-strong bg-sunken px-2.5 text-[13px] text-text-faint shadow-card transition-colors hover:border-text-faint hover:text-text-muted"
            >
              <Search size={14} />
              <span className="truncate">Jump to a table, schema or action…</span>
              <span className="ml-auto flex items-center gap-0.5">
                <Kbd>
                  <Command size={10} />
                </Kbd>
                <Kbd>K</Kbd>
              </span>
            </button>
          )}
          <IconButton ref={themeBtn} label={`Theme: ${presetName} (T)`} icon={<Palette size={17} />} onClick={() => setThemeOpen((v) => !v)} active={themeOpen} />
          {!phone && <IconButton label="Keyboard shortcuts (?)" icon={<HelpCircle size={17} />} onClick={() => setHelp(true)} />}
        </header>
        <main className="relative flex min-h-0 flex-1 flex-col">{children}</main>
      </div>

      <ThemeMenu
        anchor={themeBtn.current}
        open={themeOpen}
        onClose={() => setThemeOpen(false)}
        onCustomize={() => {
          setThemeOpen(false);
          setStudio(true);
        }}
      />
      {palette && <CommandPalette onClose={() => setPalette(false)} onTheme={() => setStudio(true)} onHelp={() => setHelp(true)} onToggleRail={() => setRailPref(!rail)} />}
      {studio && <ThemeStudio onClose={() => setStudio(false)} />}
      {help && <ShortcutsDialog onClose={() => setHelp(false)} />}
    </div>
  );
}

function Breadcrumbs({ page }: { page: Page }) {
  const crumb = useCrumbSlot();
  const item = navItem(page);
  const group = navGroupOf(page);
  const { go } = useWorkspace();
  // These two open on a list, so their name in the trail leads back to it.
  const listed = page === "data" || page === "schema";
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
      <span className="hidden text-text-faint md:inline">{group.label}</span>
      <ChevronRight size={13} className="hidden shrink-0 text-text-faint md:inline" />
      {listed && crumb ? (
        <button type="button" onClick={() => go(page)} className="flex shrink-0 items-center gap-1.5 rounded font-medium text-text-muted hover:text-text max-sm:hidden">
          <item.icon size={14} className="text-text-faint" />
          {item.label}
        </button>
      ) : (
        <span className={cn("flex shrink-0 items-center gap-1.5 font-medium", crumb ? "text-text-muted max-sm:hidden" : "text-text")}>
          <item.icon size={14} className="text-text-faint" />
          {item.label}
        </span>
      )}
      {crumb && (
        <>
          <ChevronRight size={13} className="shrink-0 text-text-faint max-sm:hidden" />
          <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-text">{crumb}</span>
        </>
      )}
    </nav>
  );
}

/** The logo an administrator set (authn_logo), else ARC's own, the same one the sign-in page shows. A custom logo
    that fails to load falls back to ARC's, as it does on the sign-in page. */
function SidebarLogo({ logoUrl, rail }: { logoUrl: string | null; rail: boolean }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (logoUrl && broken !== logoUrl) {
    return <img src={logoUrl} alt="" onError={() => setBroken(logoUrl)} className={cn("h-8 shrink-0 object-contain", rail ? "w-8" : "max-w-[7rem]")} />;
  }
  return <img src={ARC_LOGO} alt="" className="h-8 w-8 shrink-0 rounded-lg shadow-[0_1px_2px_rgb(0_0_0/.12)]" />;
}

function Sidebar({ mode, onToggle, onTheme, onHelp, closeLabel }: { mode: "rail" | "full"; onToggle: () => void; onTheme: () => void; onHelp: () => void; closeLabel?: string }) {
  const { page, go } = useWorkspace();
  const badges = useNavBadges();
  const rail = mode === "rail";
  const [menu, setMenu] = useState(false);
  const auth = useAuth();
  const { companyName, logoUrl } = useBranding();
  const me = { name: auth.fullName || auth.username || auth.email || "Signed in", login: auth.username || auth.email || "" };
  const userBtn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <div className={cn("flex h-[52px] shrink-0 items-center gap-2.5 border-b border-border", rail ? "justify-center px-2" : "px-3")}>
        <SidebarLogo logoUrl={logoUrl} rail={rail} />
        {!rail && (
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[14px] font-semibold text-text" title={companyName}>{companyName}</p>
          </div>
        )}
        {!rail && <IconButton label={closeLabel ?? "Collapse sidebar (⌘B)"} icon={closeLabel ? <X size={16} /> : <ChevronsLeft size={16} />} onClick={onToggle} size="xs" />}
      </div>

      <nav className={cn("scrollbar-thin flex-1 overflow-y-auto py-2", rail ? "px-2" : "px-2.5")}>
        {rail && (
          <button type="button" title="Expand sidebar (⌘B)" aria-label="Expand sidebar" onClick={onToggle} className="mb-2 flex h-9 w-full items-center justify-center rounded-md text-text-faint hover:bg-hover hover:text-text">
            <ChevronsRight size={16} />
          </button>
        )}
        {NAV.map((g, gi) => (
          <div key={g.label} className={cn(gi > 0 && (rail ? "mt-2 border-t border-border pt-2" : "mt-4"))}>
            {!rail && <p className="mb-1 px-2 text-[12px] font-medium text-text-faint">{g.label}</p>}
            <div className="flex flex-col gap-px">
              {g.items.map((it) => {
                const active = it.page === page;
                const badge = badges[it.page];
                return (
                  <button
                    key={it.page}
                    type="button"
                    onClick={() => go(it.page)}
                    title={rail ? it.label : undefined}
                    aria-label={rail ? it.label : undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group relative flex items-center rounded-md text-[13.5px] font-medium transition-colors max-md:h-11",
                      rail ? "h-9 justify-center" : "h-8 gap-2.5 px-2",
                      active ? "bg-selected text-text" : "text-text-muted hover:bg-hover hover:text-text",
                    )}
                  >
                    {active && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-accent-action" aria-hidden="true" />}
                    <it.icon size={16} className={cn("shrink-0", active ? "text-accent-700 dark:text-accent-300" : "text-text-faint group-hover:text-text-muted")} />
                    {!rail && <span className="min-w-0 flex-1 truncate text-left">{it.label}</span>}
                    {!rail && badge && <span title={badge.title} className={cn("tnum rounded-full px-1.5 text-[11px] font-semibold leading-[18px]", badge.tone === "danger" ? "bg-danger text-white" : "bg-accent-action text-accent-fg")}>{badge.n}</span>}
                    {rail && badge && <span className={cn("absolute right-1 top-1 h-2 w-2 rounded-full ring-2 ring-surface", badge.tone === "danger" ? "bg-danger" : "bg-accent-action")} />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className={cn("shrink-0 border-t border-border", rail ? "p-2" : "p-2.5")}>
        <button
          ref={userBtn}
          type="button"
          onClick={() => setMenu((v) => !v)}
          aria-label="Account menu"
          className={cn("flex w-full items-center gap-2.5 rounded-lg text-left hover:bg-hover", rail ? "justify-center p-1" : "p-1.5")}
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-100 text-[12px] font-semibold text-accent-800 dark:bg-accent-900 dark:text-accent-200">{initials(me.name)}</span>
          {!rail && (
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[13px] font-medium text-text">{me.name}</span>
              <span className="block truncate text-[12px] text-text-faint">Superuser</span>
            </span>
          )}
        </button>
        <Popover anchor={userBtn.current} open={menu} onClose={() => setMenu(false)} placement={rail ? "right-start" : "top-start"} width={232} title="Account" className="p-1">
          <div className="px-2 py-1.5">
            <p className="truncate text-[13px] font-medium">{me.name}</p>
            <p className="truncate text-[12px] text-text-faint">{me.login}</p>
          </div>
          <MenuSep />
          <MenuItem icon={<Palette size={14} />} kbd="T" onSelect={() => { setMenu(false); onTheme(); }}>Theme studio</MenuItem>
          <MenuItem icon={<HelpCircle size={14} />} kbd="?" onSelect={() => { setMenu(false); onHelp(); }}>Keyboard shortcuts</MenuItem>
          <MenuSep />
          <MenuItem icon={<LogOut size={14} />} onSelect={() => { setMenu(false); void auth.logout(); }}>Sign out</MenuItem>
        </Popover>
      </div>
    </>
  );
}
