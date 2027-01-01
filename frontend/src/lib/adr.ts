import { get, writable, type Readable } from "svelte/store";
import { api, type AdrNowResponse, type IsoDate, type Position } from "$lib/api";

/**
 * ADR% (average daily range %) before each position's entry, for the
 * Positions table (see the backend's sources/adr.py). Asked for a few
 * symbols at a time, the newest entries first, so the top of the table
 * fills in first; kept for the session, a value never changing once its 20
 * days are over. Only positions not known yet are asked for.
 */

/** "SYMBOL|YYYY-MM-DD" -> ADR%; null: Yahoo has no such history; absent:
 *  not known (yet). */
const state = writable<Map<string, number | null>>(new Map());
export const adrAtEntry: Readable<Map<string, number | null>> = { subscribe: state.subscribe };

/** Symbols that couldn't be asked about; they're tried again later. */
const failedState = writable<Set<string>>(new Set());
export const adrFailed: Readable<Set<string>> = { subscribe: failedState.subscribe };

export const adrKey = (p: Position): string => `${p.symbol}|${p.open_date}`;
/** A carry-in's entry day isn't known, and a currency has no stock's range. */
export const hasAdr = (p: Position): p is Position & { open_date: IsoDate } =>
  !!p.open_date && !p.is_carry_in && (p.asset_category === "STK" || p.asset_category === "CFD");

const SYMBOLS_AT_ONCE = 24;
// A failed symbol waits this long before it's asked for again.
const RETRY_MS = 5 * 60_000;
const failedAt = new Map<string, number>();
const queued = new Set<string>();
let queue: { symbol: string; date: IsoDate }[] = [];
let running = false;

export function ensureAdr(positions: Position[]): void {
  const have = get(state);
  const now = Date.now();
  for (const p of positions) {
    if (!hasAdr(p)) continue;
    const key = adrKey(p);
    if (have.has(key) || queued.has(key)) continue;
    const failed = failedAt.get(p.symbol);
    if (failed !== undefined && now - failed < RETRY_MS) continue;
    queued.add(key);
    queue.push({ symbol: p.symbol, date: p.open_date });
  }
  if (queue.length && !running) void run();
}

async function run(): Promise<void> {
  running = true;
  while (queue.length) {
    queue.sort((a, b) => b.date.localeCompare(a.date));
    const symbols = new Set<string>();
    for (const q of queue) if (symbols.size < SYMBOLS_AT_ONCE) symbols.add(q.symbol);
    const items = queue.filter((q) => symbols.has(q.symbol));
    queue = queue.filter((q) => !symbols.has(q.symbol));
    let failed = symbols;
    try {
      const r = await api.adr(items);
      failed = new Set(r.failed);
      state.update((s) => {
        const next = new Map(s);
        items.forEach((it, i) => {
          if (!failed.has(it.symbol)) next.set(`${it.symbol}|${it.date}`, r.values[i] ?? null);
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
    failedState.set(new Set(failedAt.keys()));
    for (const it of items) queued.delete(`${it.symbol}|${it.date}`);
  }
  running = false;
}

const nowBySymbol = new Map<string, Promise<AdrNowResponse>>();
/** The symbol's ADR% now, asked for when its tooltip opens. */
export function adrNow(symbol: string): Promise<AdrNowResponse> {
  let p = nowBySymbol.get(symbol);
  if (!p) {
    p = api.adrNow(symbol).catch((e: unknown) => ({ ok: false, value: null, as_of: null, error: String(e) }));
    nowBySymbol.set(symbol, p);
    // Kept a while: long enough for hovering about, not past the next close.
    setTimeout(() => nowBySymbol.delete(symbol), RETRY_MS);
  }
  return p;
}

/** Positions split by whether their ADR% is known: those with one, and how
 *  many have none (a carry-in, a currency, or no such prices at Yahoo), are
 *  still loading, or couldn't be asked about. */
export interface AdrSplit {
  known: { p: Position; adr: number }[];
  none: number;
  loading: number;
  failed: number;
}
export function splitByAdr(positions: Position[], values: Map<string, number | null>, failed: Set<string>): AdrSplit {
  const out: AdrSplit = { known: [], none: 0, loading: 0, failed: 0 };
  for (const p of positions) {
    const adr = hasAdr(p) ? values.get(adrKey(p)) : null;
    if (typeof adr === "number") out.known.push({ p, adr });
    else if (adr === null) out.none++;
    else if (failed.has(p.symbol)) out.failed++;
    else out.loading++;
  }
  return out;
}

/** Positions Stats' ADR% ranges: from `lo` up to the next one's. */
export const ADR_RANGES = [
  { lo: 0, name: "Under 4%" },
  { lo: 4, name: "4 to 6%" },
  { lo: 6, name: "6 to 8%" },
  { lo: 8, name: "8 to 10%" },
  { lo: 10, name: "10% or more" },
];
/** The range an ADR% falls in, by its place in ADR_RANGES. */
export const adrRangeOf = (adr: number): number => ADR_RANGES.findLastIndex((r) => adr >= r.lo);
