import { Activity, ArrowLeftRight, Clock, Database, FileCode2, FolderOpen, KeyRound, ListChecks, Radio, Settings2, ShieldCheck, Trash2, Users, type LucideIcon } from "lucide-react";
import type { Page } from "../data/workspace";

/* Same information architecture as admin/ui/src/layout/nav.ts — the
   redesign changes how it looks and behaves, not where things live. */
export interface NavItem {
  page: Page;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
}
export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  { label: "Overview", items: [{ page: "overview", label: "Health", icon: Activity, shortcut: "G O" }] },
  {
    label: "Data",
    items: [
      { page: "data", label: "Data Browser", icon: Database, shortcut: "G D" },
      { page: "schema", label: "Schema Builder", icon: FileCode2, shortcut: "G S" },
      { page: "data-jobs", label: "Import / Export", icon: ArrowLeftRight, shortcut: "G I" },
      { page: "trash", label: "Trash", icon: Trash2 },
    ],
  },
  {
    label: "Access",
    items: [
      { page: "users", label: "Users", icon: Users, shortcut: "G U" },
      { page: "roles", label: "Roles", icon: ShieldCheck, shortcut: "G R" },
      { page: "sessions", label: "Sessions", icon: Clock },
      { page: "access-keys", label: "Access Keys", icon: KeyRound, shortcut: "G K" },
    ],
  },
  {
    label: "System",
    items: [
      { page: "files", label: "File Manager", icon: FolderOpen, shortcut: "G F" },
      { page: "jobs", label: "Jobs", icon: ListChecks, shortcut: "G J" },
      { page: "events", label: "Events", icon: Radio, shortcut: "G E" },
      { page: "settings", label: "Settings", icon: Settings2 },
    ],
  },
];

export const ALL_NAV = NAV.flatMap((g) => g.items);
export const navItem = (p: Page) => ALL_NAV.find((i) => i.page === p)!;
export const navGroupOf = (p: Page) => NAV.find((g) => g.items.some((i) => i.page === p))!;
