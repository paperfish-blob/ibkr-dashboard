import { api, type ExtendedEntry, type ExtendedNowResponse, type IsoDate, type Position } from "$lib/api";
import { entryStore, nowLookup, splitByEntry, type EntryRange, type EntrySplit } from "$lib/entryStore";

/** How extended each position's stock was before its entry and at most while
 *  held, for the Positions table and Positions Stats (see the backend's sources/extended.py,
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

/** Positions split by whether it's known how extended they were before the
 *  entry. */
export const splitByExtended = (
  positions: Position[],
  values: Map<string, ExtendedEntry | null>,
  failed: Set<string>,
): EntrySplit => splitByEntry(positions, extendedKey, values, failed, (e) => e.before.multiple);

/** Positions Stats' Extended ranges. */
export const EXTENDED_RANGES: EntryRange[] = [
  { lo: -Infinity, name: "Below MA 50", hideEmpty: true },
  { lo: 0, name: "0 to 2×" },
  { lo: 2, name: "2 to 4×" },
  { lo: 4, name: "4 to 5×" },
  { lo: 5, name: "5 to 7×" },
  { lo: 7, name: "7 to 9×" },
  { lo: 9, name: "9 to 11×" },
  { lo: 11, name: "11× or more" },
];
