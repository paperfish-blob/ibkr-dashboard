/**
 * Positions Simulate's cold streak rule: trade smaller after a poor run.
 * A position opened while cold is resized by `size`; cold means that, of
 * the last N trades closed before it was opened, `wins` or fewer won (or,
 * counting by days, that `pct`% or fewer of those closed in the last D days
 * did).
 *
 * Unlike the page's other rules it depends on the other trades, so it
 * always runs last: the trades it looks back on are the ones the Exclude
 * rules and the daily limit (lib/simDaily) leave, since a trade never taken can't make anyone cold. Resizing
 * never changes whether a trade won, so the × and ÷ rules don't matter to
 * it. A win is judged by the actual realized P&L.
 *
 * It only uses what was known at entry: a trade counts from the moment its
 * last exit filled. Nothing here knows about Svelte or the page.
 */
import type { Position } from "$lib/api";
import { num } from "$lib/format";

export type ColdUnit = "trades" | "days";

export interface ColdRule {
  on: boolean;
  /** The size while cold, as a multiple of the usual one. */
  size: number;
  unit: ColdUnit;
  /** By trades: cold at `wins` or fewer of the last `trades`. */
  wins: number;
  trades: number;
  /** By days: cold at `pct`% or fewer of those closed in the last `days`. */
  pct: number;
  days: number;
}

export const SIZE_MIN = 0.1;
export const SIZE_MAX = 1;
export const SIZES: { value: number; name: string }[] = [
  { value: 0.25, name: "Quarter" },
  { value: 0.33, name: "One third" },
  { value: 0.5, name: "Half" },
  { value: 0.67, name: "Two thirds" },
  { value: 0.75, name: "Three quarters" },
];
export const WINS = [0, 1, 2, 3];
export const TRADES = [5, 8, 10, 12, 15, 20];
export const PCTS = [10, 15, 20];
export const DAYS = [7, 14, 21, 30];
/** Fewer closed trades than this in the days looked at say nothing. */
export const MIN_IN_DAYS = 5;

export const defaultCold = (): ColdRule => ({ on: false, size: 0.5, unit: "trades", wins: 1, trades: 10, pct: 15, days: 14 });

/** A typed size ("0.5", ".5", "0,5"), to two decimals; null when it isn't a
 *  number from SIZE_MIN to SIZE_MAX. */
export function parseSize(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const v = Math.round(Number(t) * 100) / 100;
  return v >= SIZE_MIN && v <= SIZE_MAX ? v : null;
}

/** A stored rule made safe; anything unreadable falls back to the default. */
export function readCold(raw: unknown): ColdRule {
  const d = defaultCold();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  const one = (v: unknown, of: number[], or: number) => (of.includes(v as number) ? (v as number) : or);
  return {
    on: r.on === true,
    size: parseSize(String(r.size)) ?? d.size,
    unit: r.unit === "days" ? "days" : "trades",
    wins: one(r.wins, WINS, d.wins),
    trades: one(r.trades, TRADES, d.trades),
    pct: one(r.pct, PCTS, d.pct),
    days: one(r.days, DAYS, d.days),
  };
}

/** The link's `cold=`: "0.5,1,10" by trades, "0.5,15%,14d" by days. */
export const coldParam = (c: ColdRule): string =>
  c.unit === "days" ? `${c.size},${c.pct}%,${c.days}d` : `${c.size},${c.wins},${c.trades}`;

/** coldParam read back, on; nothing readable: null. */
export function parseColdParam(s: string | null): ColdRule | null {
  const m = /^([\d.]+),(\d+)(%?),(\d+)(d?)$/.exec(s ?? "");
  if (!m || !!m[3] !== !!m[5]) return null;
  const [a, b] = [Number(m[2]), Number(m[4])];
  return readCold({ on: true, size: m[1], ...(m[3] ? { unit: "days", pct: a, days: b } : { unit: "trades", wins: a, trades: b }) });
}

/** "0–1 wins in the last 10 trades". */
export const describeCold = (c: ColdRule): string =>
  c.unit === "days"
    ? `${c.pct}% or less won in the last ${c.days} days`
    : `${c.wins === 0 ? "0" : `0–${c.wins}`} wins in the last ${c.trades} trades`;

/** A closed trade as the rule sees it. */
export interface ClosedTrade {
  p: Position;
  /** "YYYY-MM-DD HH:MM:SS" of its last exit fill. */
  at: string;
  won: boolean;
}

/** The trades to look back on, oldest close first: every closed position
 *  but cash and carry-ins, less the excluded. One with no exit time counts
 *  from the end of its day, never earlier. */
export function closedTrades(history: Position[], excluded: Set<Position>): ClosedTrade[] {
  const out: ClosedTrade[] = [];
  for (const p of history) {
    if (p.is_open || p.is_carry_in || !p.exit_date || p.realized_pnl === null || p.asset_category === "CASH" || excluded.has(p)) continue;
    let at = "";
    for (const l of p.exit_legs) {
      const t = `${l.trade_date} ${l.trade_time || "99"}`;
      if (t > at) at = t;
    }
    out.push({ p, at: at || `${p.exit_date} 99`, won: num(p.realized_pnl) > 0 });
  }
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** What the rule saw at one moment. */
export interface Form {
  cold: boolean;
  /** The trades it judged, oldest first. */
  seen: ClosedTrade[];
  wins: number;
  /** Too few closed trades to judge, so the size stays normal. */
  few: boolean;
}

function minusDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/** The form at a moment: `day`, and `time` within it ("" = before any
 *  trade that day). */
export function formAt(closed: ClosedTrade[], c: ColdRule, day: string, time: string): Form {
  const now = `${day} ${time}`;
  let lo = 0;
  let hi = closed.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (closed[mid].at <= now) lo = mid + 1;
    else hi = mid;
  }
  let from = Math.max(0, lo - c.trades);
  if (c.unit === "days") {
    const first = minusDays(day, c.days);
    from = lo;
    while (from > 0 && closed[from - 1].at.slice(0, 10) >= first) from--;
  }
  const seen = closed.slice(from, lo);
  const wins = seen.filter((t) => t.won).length;
  const few = seen.length < (c.unit === "days" ? MIN_IN_DAYS : c.trades);
  const cold = !few && (c.unit === "days" ? wins * 100 <= c.pct * seen.length : wins <= c.wins);
  return { cold, seen, wins, few };
}

/** The positions opened while cold. One with no entry day is never one. */
export function coldPositions(pool: Position[], closed: ClosedTrade[], c: ColdRule): Set<Position> {
  return new Set(pool.filter((p) => p.open_date && formAt(closed, c, p.open_date, p.open_time).cold));
}
