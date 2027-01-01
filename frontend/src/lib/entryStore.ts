import { get, writable, type Readable } from "svelte/store";
import type { IsoDate, Position } from "$lib/api";

/**
 * Values the backend works out from a stock's prices around each position's
 * entry (ADR%: lib/adr, Extended: lib/extendedAtEntry), for the Positions
 * table and Positions Stats. Asked for a few symbols at a time, the newest entries first, so the
 * top of the table fills in first, and kept for the session. Only positions
 * not known yet are asked for.
 */
export interface EntryStore<V> {
  /** By `keyOf`. null: Yahoo has no such history; absent: not known (yet). */
  values: Readable<Map<string, V | null>>;
  /** Symbols that couldn't be asked about; they're tried again later. */
  failed: Readable<Set<string>>;
  ensure: (positions: Position[]) => void;
}

/** A position whose entry has prices to look at: a carry-in's entry day
 *  isn't known, and a currency has no stock's range. */
export const hasEntryPrices = (p: Position): p is Position & { open_date: IsoDate } =>
  !!p.open_date && !p.is_carry_in && (p.asset_category === "STK" || p.asset_category === "CFD");

const SYMBOLS_AT_ONCE = 24;
// A failed symbol waits this long before it's asked for again.
const RETRY_MS = 5 * 60_000;

export function entryStore<I extends { symbol: string; date: IsoDate }, V>(
  keyOf: (p: Position) => string,
  itemOf: (p: Position & { open_date: IsoDate }) => I,
  ask: (items: I[]) => Promise<{ values: (V | null)[]; failed: string[] }>,
): EntryStore<V> {
  const values = writable<Map<string, V | null>>(new Map());
  const failedSymbols = writable<Set<string>>(new Set());
  const failedAt = new Map<string, number>();
  const queued = new Set<string>();
  let queue: { key: string; item: I }[] = [];
  let running = false;

  function ensure(positions: Position[]): void {
    const have = get(values);
    const now = Date.now();
    for (const p of positions) {
      if (!hasEntryPrices(p)) continue;
      const key = keyOf(p);
      if (have.has(key) || queued.has(key)) continue;
      const failed = failedAt.get(p.symbol);
      if (failed !== undefined && now - failed < RETRY_MS) continue;
      queued.add(key);
      queue.push({ key, item: itemOf(p) });
    }
    if (queue.length && !running) void run();
  }

  async function run(): Promise<void> {
    running = true;
    while (queue.length) {
      queue.sort((a, b) => b.item.date.localeCompare(a.item.date));
      const symbols = new Set<string>();
      for (const q of queue) if (symbols.size < SYMBOLS_AT_ONCE) symbols.add(q.item.symbol);
      const batch = queue.filter((q) => symbols.has(q.item.symbol));
      queue = queue.filter((q) => !symbols.has(q.item.symbol));
      let failed = symbols;
      try {
        const r = await ask(batch.map((q) => q.item));
        failed = new Set(r.failed);
        values.update((s) => {
          const next = new Map(s);
          batch.forEach((q, i) => {
            if (!failed.has(q.item.symbol)) next.set(q.key, r.values[i] ?? null);
          });
          return next;
        });
      } catch {
        // The backend is down: all of them wait for the retry.
      }
      for (const s of symbols) {
        if (failed.has(s)) failedAt.set(s, Date.now());
        else failedAt.delete(s);
      }
      failedSymbols.set(new Set(failedAt.keys()));
      for (const q of batch) queued.delete(q.key);
    }
    running = false;
  }

  return { values: { subscribe: values.subscribe }, failed: { subscribe: failedSymbols.subscribe }, ensure };
}

/** Positions split by whether their value is known: those with one, and how
 *  many have none (a carry-in, a currency, or no such prices at Yahoo), are
 *  still loading, or couldn't be asked about. */
export interface EntrySplit {
  known: { p: Position; value: number }[];
  none: number;
  loading: number;
  failed: number;
}
export function splitByEntry<V>(
  positions: Position[],
  keyOf: (p: Position) => string,
  values: Map<string, V | null>,
  failed: Set<string>,
  numberOf: (v: V) => number | null,
): EntrySplit {
  const out: EntrySplit = { known: [], none: 0, loading: 0, failed: 0 };
  for (const p of positions) {
    const v = hasEntryPrices(p) ? values.get(keyOf(p)) : null;
    const value = v === null || v === undefined ? v : numberOf(v);
    if (typeof value === "number") out.known.push({ p, value });
    else if (value === null) out.none++;
    else if (failed.has(p.symbol)) out.failed++;
    else out.loading++;
  }
  return out;
}

/** A Positions Stats range of values: from `lo` up to the next one's. */
export interface EntryRange {
  lo: number;
  name: string;
  /** No bar when it has no positions. */
  hideEmpty?: boolean;
}
/** The range a value falls in, by its place in `ranges`. */
export const rangeOf = (ranges: EntryRange[], value: number): number => ranges.findLastIndex((r) => value >= r.lo);

/** A symbol's value now, asked for when its tooltip opens and kept a while:
 *  long enough for hovering about, not past the next close. */
export function nowLookup<R extends { ok: boolean; error: string }>(
  ask: (symbol: string) => Promise<R>,
  none: R,
): (symbol: string) => Promise<R> {
  const bySymbol = new Map<string, Promise<R>>();
  return (symbol) => {
    let p = bySymbol.get(symbol);
    if (!p) {
      p = ask(symbol).catch((e: unknown) => ({ ...none, error: String(e) }));
      bySymbol.set(symbol, p);
      setTimeout(() => bySymbol.delete(symbol), RETRY_MS);
    }
    return p;
  };
}
