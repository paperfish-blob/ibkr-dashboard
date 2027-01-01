import { api, type AdrNowResponse, type IsoDate, type Position } from "$lib/api";
import { entryStore, hasEntryPrices, nowLookup } from "$lib/entryStore";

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
    const adr = hasEntryPrices(p) ? values.get(adrKey(p)) : null;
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
