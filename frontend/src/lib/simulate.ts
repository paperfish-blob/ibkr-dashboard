/**
 * Positions Simulate: what the realized P&L would have been had some
 * positions been sized differently.
 *
 * A rule picks positions (its conditions are the Filters popover's, matched
 * by lib/positionFilters applyPositionFilters on the page) and resizes them:
 * × X or ÷ X on every leg's quantity, or Exclude, × 0: the trade never
 * taken. A position takes the product of the factors of every rule it
 * matches -- × 2 and × 1.5 make × 3, and anything with an Exclude is 0 --
 * so rule order never matters. An excluded position's P&L and commission
 * are 0, and it drops out of the simulated side's counts (win rate, 1R,
 * Avg R:R) rather than counting as a $0 trade. Prices stay as they were, so the P&L before
 * commission scales by the factor; the commission, already inside
 * realized_pnl (negative), either scales with it or stays what was paid.
 *
 * Nothing here knows about Svelte or the page: it takes the positions, which
 * rules each matched, and returns numbers.
 */
import type { Position } from "$lib/api";
import { num } from "$lib/format";
import { entryCost } from "$lib/positionReturn";

export type SizeMode = "x" | "d" | "e";
export const X_MIN = 1;
export const X_MAX = 5;
export const X_STEP = 0.25;
export const X_PRESETS = [1.5, 2, 3];

/** A rule's factor: × X, ÷ X, or 0 for Exclude. */
export const factorOf = (mode: SizeMode, x: number): number => (mode === "e" ? 0 : mode === "x" ? x : 1 / x);

/** A size of 0: left out of the simulation. */
export const isExcluded = (f: number): boolean => f === 0;

/** A combined size of × 4 or more, or ÷ 4 or less -- two rules stacking,
 *  the case most likely to be a mistake. Not an exclusion: that's meant. */
export const isExtreme = (f: number): boolean => f > 0 && (f >= 4 - 1e-9 || f <= 0.25 + 1e-9);

/** "×3", "÷1.33", "×1", "Excluded". */
export function fmtSize(f: number): string {
  if (isExcluded(f)) return "Excluded";
  const r = (v: number) => String(Math.round(v * 100) / 100);
  return f >= 1 - 1e-9 ? `×${r(f)}` : `÷${r(1 / f)}`;
}

/** One position's realized P&L resized by `f`. `commission` is the one it
 *  paid, negative and already inside `pnl`. Excluded (`f` 0): 0, the
 *  commission too, since a trade not taken pays none. */
export function resizedPnl(pnl: number, commission: number, f: number, commissionsScale: boolean): number {
  if (isExcluded(f)) return 0;
  return commissionsScale ? f * pnl : f * (pnl - commission) + commission;
}

export interface SimRow {
  p: Position;
  /** Realized P&L as it was, and as it would have been. */
  actual: number;
  sim: number;
  /** The product of the factors of the rules it matched (1: none). */
  f: number;
  /** The rules it matched, by index. */
  hit: number[];
}

/** Every position with its factor and simulated P&L. `matches[i]` is what
 *  rule i matched, `factors[i]` its factor. */
export function simulateRows(
  pool: Position[],
  matches: Set<Position>[],
  factors: number[],
  commissionsScale: boolean,
): SimRow[] {
  return pool.map((p) => {
    const hit = matches.flatMap((m, i) => (m.has(p) ? [i] : []));
    const f = hit.reduce((a, i) => a * factors[i], 1);
    const actual = num(p.realized_pnl);
    return { p, actual, sim: resizedPnl(actual, num(p.commission), f, commissionsScale), f, hit };
  });
}

/** The two rules that run last, in their order. In a row's `hit` they come
 *  after the numbered rules: at index `rules`, then `rules` + 1. */
export const LATE_NAMES = ["Daily limit", "Cold streak"];

/** "Rule 1", "Rules 1 + 2", "Cold streak", "Rule 1 + Daily limit", given how
 *  many numbered rules there are. */
export function rulesLabel(hit: number[], rules: number): string {
  const nos = hit.filter((h) => h < rules).map((h) => h + 1);
  const parts = nos.length ? [`${nos.length > 1 ? "Rules" : "Rule"} ${nos.join(" + ")}`] : [];
  for (const h of hit) if (h >= rules) parts.push(LATE_NAMES[h - rules]);
  return parts.join(" + ");
}

/** What one of them changes: the drawdown and P&L without it and with it. */
export interface LateEffect {
  drawdown: { without: number; with: number };
  pnl: { without: number; with: number };
  /** The positions counted before it ran. */
  of: number;
  /** Something ran before it that changed a size, so "without" isn't the
   *  actual. */
  onTop: boolean;
}
export function lateEffect(without: SimRow[], after: SimRow[], dayOf: (p: Position) => string | null): LateEffect {
  const dd = (list: SimRow[]) => maxDrawdown(cumulative(list, dayOf).map((p) => p.sim));
  const sum = (list: SimRow[]) => list.reduce((a, r) => a + r.sim, 0);
  return {
    drawdown: { without: dd(without), with: dd(after) },
    pnl: { without: sum(without), with: sum(after) },
    of: counted(without).length,
    onTop: without.some((r) => Math.abs(r.f - 1) > 1e-9),
  };
}

/** Positions that matched the same rules -- every row sits in exactly one,
 *  so the combinations add up to the total. */
export interface Combo {
  hit: number[];
  f: number;
  rows: SimRow[];
}
export function combos(rows: SimRow[]): { list: Combo[]; rest: SimRow[] } {
  const by = new Map<string, Combo>();
  const rest: SimRow[] = [];
  for (const r of rows) {
    if (!r.hit.length) {
      rest.push(r);
      continue;
    }
    const key = r.hit.join("+");
    const c = by.get(key) ?? { hit: r.hit, f: r.f, rows: [] };
    c.rows.push(r);
    by.set(key, c);
  }
  // One rule before two, then by the rules' order.
  const list = [...by.values()].sort(
    (a, b) => a.hit.length - b.hit.length || a.hit.join(",").localeCompare(b.hit.join(","), undefined, { numeric: true }),
  );
  return { list, rest };
}

/** Wins, losses and their dollars, over some P&Ls. */
export interface Tally {
  n: number;
  pnl: number;
  wins: number;
  losses: number;
  /** Dollars won by the winners, and lost by the losers (positive). */
  winSum: number;
  lossSum: number;
}
export function tally(values: number[]): Tally {
  const t: Tally = { n: values.length, pnl: 0, wins: 0, losses: 0, winSum: 0, lossSum: 0 };
  for (const v of values) {
    t.pnl += v;
    if (v > 0) {
      t.wins++;
      t.winSum += v;
    } else if (v < 0) {
      t.losses++;
      t.lossSum -= v;
    }
  }
  return t;
}
/** Average win $ ÷ average loss $; null without a win and a loss. */
export const avgRR = (t: Tally): number | null => (t.wins && t.losses ? t.winSum / t.wins / (t.lossSum / t.losses) : null);
/** 1R: the average loss in dollars; null when nothing lost. */
export const oneROf = (t: Tally): number | null => (t.losses ? t.lossSum / t.losses : null);
export const winRateOf = (t: Tally): number | null => (t.n ? t.wins / t.n : null);

export interface CumPoint {
  day: string;
  actual: number;
  sim: number;
}
/** Running totals, one point per day by `dayOf` (rows without a day are
 *  left out). */
export function cumulative(rows: SimRow[], dayOf: (p: Position) => string | null): CumPoint[] {
  const perDay = new Map<string, { actual: number; sim: number }>();
  for (const r of rows) {
    const d = dayOf(r.p);
    if (!d) continue;
    const t = perDay.get(d) ?? { actual: 0, sim: 0 };
    t.actual += r.actual;
    t.sim += r.sim;
    perDay.set(d, t);
  }
  let a = 0;
  let s = 0;
  return [...perDay.keys()].sort().map((day) => {
    const t = perDay.get(day)!;
    a += t.actual;
    s += t.sim;
    return { day, actual: a, sim: s };
  });
}

/** The largest fall from a high in running totals (positive dollars),
 *  starting from 0. */
export function maxDrawdown(totals: number[]): number {
  let peak = 0;
  let dd = 0;
  for (const v of totals) {
    peak = Math.max(peak, v);
    dd = Math.max(dd, peak - v);
  }
  return dd;
}

/** The most money at work on any one day: the entry cost of every position
 *  held that day, as it was and resized. An open position is held until
 *  `today`; one whose cost is unknown (a carry-in) is left out. */
export function peakCapital(rows: SimRow[], today = new Date().toISOString().slice(0, 10)): { actual: number; sim: number } {
  const held = rows.flatMap((r) => {
    const cost = entryCost(r.p);
    // An open position is still held: count it up to today.
    const to = r.p.is_open ? today : r.p.exit_date;
    return cost !== null && r.p.open_date && to
      ? [{ from: r.p.open_date, to, cost, f: r.f }]
      : [];
  });
  const days = [...new Set(held.flatMap((h) => [h.from, h.to]))].sort();
  let actual = 0;
  let sim = 0;
  for (const d of days) {
    let a = 0;
    let s = 0;
    for (const h of held) {
      if (h.from <= d && d <= h.to) {
        a += h.cost;
        s += h.cost * h.f;
      }
    }
    actual = Math.max(actual, a);
    sim = Math.max(sim, s);
  }
  return { actual, sim };
}

/** Positions whose resizing turned a win into a loss or back -- only
 *  possible while commissions stay fixed. An excluded one isn't flipped:
 *  it's gone. */
export const flipped = (rows: SimRow[]): SimRow[] =>
  rows.filter((r) => !isExcluded(r.f) && r.actual > 0 !== r.sim > 0 && r.actual !== 0);

/** The rows the simulated side counts: every one but the excluded. */
export const counted = (rows: SimRow[]): SimRow[] => rows.filter((r) => !isExcluded(r.f));
