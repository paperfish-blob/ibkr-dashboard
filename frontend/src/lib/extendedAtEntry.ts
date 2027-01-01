import { api, type ExtendedEntry, type ExtendedNowResponse, type IsoDate, type Position } from "$lib/api";
import { entryStore, nowLookup } from "$lib/entryStore";

/** How extended each position's stock was before its entry and at most while
 *  held, for the Positions table (see the backend's sources/extended.py,
 *  which does the same sums as the chart's marks in lib/indicators). */

/** The peak depends on the exit too, so a position that closes is asked for
 *  again. */
export const extendedKey = (p: Position): string => `${p.symbol}|${p.open_date}|${p.exit_date ?? ""}`;

const store = entryStore<{ symbol: string; date: IsoDate; exit: IsoDate | null }, ExtendedEntry>(
  extendedKey,
  (p) => ({ symbol: p.symbol, date: p.open_date, exit: p.is_open ? null : p.exit_date }),
  api.extended,
);
export const extendedAtEntry = store.values;
export const extendedFailed = store.failed;
export const ensureExtended = store.ensure;

export const extendedNow = nowLookup<ExtendedNowResponse>(api.extendedNow, { ok: false, value: null, error: "" });
