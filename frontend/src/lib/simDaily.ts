/**
 * Positions Simulate's daily limit: after the first `max` new positions of a
 * day, the rest are skipped (never taken, like Exclude) or resized by `size`.
 *
 * Like the cold streak it depends on the other trades, so it runs after the
 * page's own rules, and before the cold streak (lib/simCold): a position an
 * Exclude rule leaves out doesn't use up one of the day's places, and one
 * skipped here can't make anyone cold.
 *
 * A day's positions count in the order they were opened, whatever the page
 * lists: one still open, or closed in another year, took its place too.
 * Adding to a position isn't a new one; buying a stock back after closing it
 * is. Nothing here knows about Svelte or the page.
 */
import { journalKey, type Position } from "$lib/api";
import { parseSize } from "$lib/simCold";

export interface DailyRule {
  on: boolean;
  /** New positions a day at the normal size. */
  max: number;
  /** The rest are skipped; otherwise they get `size`. */
  skip: boolean;
  size: number;
}

export const MAX_MIN = 1;
export const MAX_MAX = 20;
export const MAXES: { value: number }[] = [1, 2, 3, 4, 5].map((value) => ({ value }));

export const defaultDaily = (): DailyRule => ({ on: false, max: 2, skip: true, size: 0.5 });

/** A typed limit: a whole number from MAX_MIN to MAX_MAX, else null. */
export function parseMax(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const v = Number(t);
  return v >= MAX_MIN && v <= MAX_MAX ? v : null;
}

/** A stored rule made safe; anything unreadable falls back to the default. */
export function readDaily(raw: unknown): DailyRule {
  const d = defaultDaily();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  return {
    on: r.on === true,
    max: parseMax(String(r.max)) ?? d.max,
    skip: r.skip !== false,
    size: parseSize(String(r.size)) ?? d.size,
  };
}

/** The factor for a position past the limit. */
export const dailyFactor = (r: DailyRule): number => (r.skip ? 0 : r.size);

/** The link's `daily=`: "2" skips the rest, "2,0.5" resizes them. */
export const dailyParam = (r: DailyRule): string => (r.skip ? `${r.max}` : `${r.max},${r.size}`);

/** dailyParam read back, on; nothing readable: null. */
export function parseDailyParam(s: string | null): DailyRule | null {
  const m = /^(\d+)(?:,([\d.]+))?$/.exec(s ?? "");
  if (!m || parseMax(m[1]) === null) return null;
  return readDaily({ on: true, max: m[1], skip: m[2] === undefined, size: m[2] });
}

/** "2 new positions a day, skip the rest". */
export const describeDaily = (r: DailyRule): string =>
  `${r.max} new position${r.max === 1 ? "" : "s"} a day, ${r.skip ? "skip the rest" : `the rest ${r.size}×`}`;

/** The positions opened each day, in order, less cash, carry-ins and the
 *  excluded. */
export function byDay(history: Position[], excluded: Set<Position>): Map<string, Position[]> {
  const days = new Map<string, Position[]>();
  for (const p of history) {
    if (!p.open_date || p.is_carry_in || p.asset_category === "CASH" || excluded.has(p)) continue;
    const day = days.get(p.open_date);
    if (day) day.push(p);
    else days.set(p.open_date, [p]);
  }
  for (const day of days.values()) day.sort((a, b) => (a.open_time < b.open_time ? -1 : a.open_time > b.open_time ? 1 : 0));
  return days;
}

/** Those past the limit, by journalKey: the same position is a different
 *  object in the page's year and in every year's positions. */
export function pastLimit(days: Map<string, Position[]>, max: number): Set<string> {
  const out = new Set<string>();
  for (const day of days.values()) for (const p of day.slice(max)) out.add(journalKey(p));
  return out;
}
