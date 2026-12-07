/** A small, dependency-free cron reader: 5 fields, UTC, with lists, ranges and steps. */
const RANGES: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]];
const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface Cron { sets: Set<number>[]; star: boolean[]; raw: string[] }

export function parseCron(expr: string): Cron | string {
  const raw = expr.trim().split(/\s+/);
  if (raw.length !== 5) return `Needs 5 fields (minute hour day month weekday); got ${raw.length}.`;
  const sets: Set<number>[] = [];
  const names = ["minute", "hour", "day of month", "month", "weekday"];
  for (let i = 0; i < 5; i++) {
    const [lo, hi] = RANGES[i];
    const set = new Set<number>();
    for (const part of raw[i].split(",")) {
      const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
      if (!m) return `Can't read “${part}” in the ${names[i]} field.`;
      const step = m[4] ? Number(m[4]) : 1;
      let a = m[1] === "*" ? lo : Number(m[2]);
      let b = m[1] === "*" ? hi : m[3] !== undefined ? Number(m[3]) : m[4] ? hi : a;
      if (i === 4) { if (a === 7) a = 0; if (b === 7) b = 6; }
      if (a < lo || b > hi || a > b || step < 1) return `${part} is outside ${lo}–${hi} for the ${names[i]} field.`;
      for (let v = a; v <= b; v += step) set.add(v);
    }
    sets.push(set);
  }
  return { sets, star: raw.map((r) => r === "*"), raw };
}

function matchesDay(c: Cron, d: Date) {
  const dom = c.sets[2].has(d.getUTCDate());
  const dow = c.sets[4].has(d.getUTCDay());
  if (!c.star[2] && !c.star[4]) return dom || dow;
  return dom && dow;
}

/** The next `n` times after `from`, in UTC. Skips whole days and hours that can't match. */
export function nextRuns(c: Cron, from: Date, n = 5): Date[] {
  const out: Date[] = [];
  const t = new Date(from.getTime());
  t.setUTCSeconds(0, 0);
  t.setUTCMinutes(t.getUTCMinutes() + 1);
  const limit = from.getTime() + 4 * 366 * 86400000;
  while (out.length < n && t.getTime() < limit) {
    if (!c.sets[3].has(t.getUTCMonth() + 1) || !matchesDay(c, t)) { t.setUTCDate(t.getUTCDate() + 1); t.setUTCHours(0, 0); continue; }
    if (!c.sets[1].has(t.getUTCHours())) { t.setUTCHours(t.getUTCHours() + 1, 0); continue; }
    if (c.sets[0].has(t.getUTCMinutes())) out.push(new Date(t.getTime()));
    t.setUTCMinutes(t.getUTCMinutes() + 1);
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");
const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const single = (s: string) => /^\d+$/.test(s);
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Plain English for the common shapes; falls back to a field-by-field reading. */
export function describeCron(expr: string): string {
  const c = parseCron(expr);
  if (typeof c === "string") return c;
  const [mi, h, dom, mon, dow] = c.raw;
  const step = (s: string) => /^\*\/(\d+)$/.exec(s)?.[1];
  let when: string;
  if (step(mi) && h === "*") when = `Every ${step(mi)} minutes`;
  else if (mi === "*" && h === "*") when = "Every minute";
  else if (single(mi) && h === "*") when = mi === "0" ? "Every hour, on the hour" : `Every hour at :${pad(+mi)}`;
  else if (single(mi) && step(h)) when = `Every ${step(h)} hours at :${pad(+mi)}`;
  else if (single(mi) && /^[\d,]+$/.test(h)) when = `At ${list(h.split(",").map((x) => `${pad(+x)}:${pad(+mi)}`))}`;
  else when = `At minute ${mi} past hour ${h}`;

  let days = "";
  if (dom === "*" && dow === "*") days = when.startsWith("At ") ? "every day" : "";
  else if (dom === "*") {
    days = dow === "1-5" ? "on weekdays" : dow === "0,6" || dow === "6,0" ? "on weekends" : `on ${list([...c.sets[4]].sort().map((d) => `${DOW[d]}s`))}`;
  } else if (dow === "*") days = `on the ${list([...c.sets[2]].sort((a, b) => a - b).map(ord))} of ${mon === "*" ? "every month" : list([...c.sets[3]].map((m) => MON[m - 1]))}`;
  else days = `on the ${dom} or ${dow}`;
  if (mon !== "*" && dom === "*") days += ` in ${list([...c.sets[3]].map((m) => MON[m - 1]))}`;
  return `${when}${days ? ` ${days}` : ""}${when.startsWith("At ") || h !== "*" ? " (UTC)" : ""}`;
}

export const fmtUtc = (d: Date) => `${DOW[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()} ${MON[d.getUTCMonth()].slice(0, 3)}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;

export function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${Math.round(s % 60)}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
