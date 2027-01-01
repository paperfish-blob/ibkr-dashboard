import { api, type AdrNowResponse, type IsoDate, type Position } from "$lib/api";
import { entryStore, nowLookup, splitByEntry, type EntryRange, type EntrySplit } from "$lib/entryStore";

/** ADR% (average daily range %) before each position's entry, for the
 *  Positions table and Positions Stats (see the backend's sources/adr.py). */

export const adrKey = (p: Position): string => `${p.symbol}|${p.open_date}`;

const store = entryStore<{ symbol: string; date: IsoDate }, number>(
  adrKey,
  (p) => ({ symbol: p.symbol, date: p.open_date }),
  api.adr,
);
export const adrAtEntry = store.values;
export const adrFailed = store.failed;
export const ensureAdr = store.ensure;

/** The symbol's ADR% now. */
export const adrNow = nowLookup<AdrNowResponse>(api.adrNow, { ok: false, value: null, as_of: null, error: "" });

/** Positions split by whether their ADR% is known. */
export const splitByAdr = (positions: Position[], values: Map<string, number | null>, failed: Set<string>): EntrySplit =>
  splitByEntry(positions, adrKey, values, failed, (adr) => adr);

/** Positions Stats' ADR% ranges. */
export const ADR_RANGES: EntryRange[] = [
  { lo: 0, name: "Under 4%" },
  { lo: 4, name: "4 to 6%" },
  { lo: 6, name: "6 to 8%" },
  { lo: 8, name: "8 to 10%" },
  { lo: 10, name: "10% or more" },
];
