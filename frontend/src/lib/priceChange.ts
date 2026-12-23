import { get, writable, type Readable } from "svelte/store";
import { api, type IsoDate } from "$lib/api";

/**
 * Each position's % change over N trading days up to the close before its
 * entry (see the backend's sources/price_change.py), fetched one day count
 * at a time and kept for the session: a value never changes once the close
 * before the entry exists. Only positions not fetched yet are asked for, so
 * the Positions feed's 30s refresh costs nothing unless a new one appears.
 */
export interface PriceChanges {
  /** days -> "SYMBOL|YYYY-MM-DD" -> change (null: no close history) */
  tables: Map<number, Map<string, number | null>>;
  error: string;
}

const state = writable<PriceChanges>({ tables: new Map(), error: "" });
export const priceChanges: Readable<PriceChanges> = { subscribe: state.subscribe };

export const changeKey = (symbol: string, date: IsoDate) => `${symbol}|${date}`;

const inflight = new Set<number>();
// A failed day count waits this long before it's asked for again, so an
// unreadable close file isn't hammered by every reactive re-run.
const RETRY_MS = 30_000;
const failedAt = new Map<number, number>();

export function ensurePriceChanges(days: number[], items: { symbol: string; date: IsoDate }[]): void {
  const tables = get(state).tables;
  for (const d of new Set(days)) {
    if (inflight.has(d)) continue;
    const failed = failedAt.get(d);
    if (failed !== undefined && Date.now() - failed < RETRY_MS) continue;
    const have = tables.get(d);
    const seen = new Set<string>();
    const missing = items.filter((it) => {
      const k = changeKey(it.symbol, it.date);
      if (have?.has(k) || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (!missing.length) continue;
    inflight.add(d);
    api
      .priceChange([d], missing)
      .then((r) => {
        if (!r.ok) throw new Error(r.error || "Price changes unavailable");
        failedAt.delete(d);
        state.update((s) => {
          const next = new Map(s.tables);
          const t = new Map(next.get(d) ?? []);
          missing.forEach((it, i) => t.set(changeKey(it.symbol, it.date), r.values[i]?.[0] ?? null));
          next.set(d, t);
          return { tables: next, error: "" };
        });
      })
      .catch((e: unknown) => {
        failedAt.set(d, Date.now());
        state.update((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
      })
      .finally(() => inflight.delete(d));
  }
}
