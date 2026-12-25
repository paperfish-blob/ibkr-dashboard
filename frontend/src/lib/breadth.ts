import { readable } from "svelte/store";
import { api, type BreadthHistoryResponse } from "$lib/api";
import { parseISODay } from "$lib/format";

/**
 * One request per MA window, shared by every strip on the page. Kept for
 * the session -- the series only changes once a day, when the shared close
 * data is refreshed. A failure isn't kept, so the next strip retries.
 */
const loads = new Map<number, Promise<BreadthHistoryResponse>>();

export function loadBreadth(ma: number): Promise<BreadthHistoryResponse> {
  let p = loads.get(ma);
  if (!p) {
    p = api.breadthHistory(ma).then((r) => {
      if (!r.ok) loads.delete(ma);
      return r;
    });
    p.catch(() => loads.delete(ma));
    loads.set(ma, p);
  }
  return p;
}

/**
 * A lookup for the reading at the close before a day -- what the market
 * looked like when a trade was made that day, since the day's own reading
 * only exists once it has closed. null before the series starts, and for a
 * day past its last session unless only a weekend sits in between: a
 * reading a week stale would pass for the day before.
 */
export function breadthBefore(r: BreadthHistoryResponse | null): (day: string) => number | null {
  const points = r?.ok ? r.points : [];
  const asOf = r?.as_of ?? null;
  return (day) => {
    // Last point strictly before `day` (points are oldest first).
    let lo = 0;
    let hi = points.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (points[mid].date < day) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0) return null;
    const prev = points[lo - 1];
    if (lo === points.length && asOf && !onlyWeekendBetween(asOf, day)) return null;
    return prev.pct;
  };
}

/** Nothing but a weekend between the two days (both left out). */
export function onlyWeekendBetween(older: string, newer: string): boolean {
  const cursor = parseISODay(older);
  const end = parseISODay(newer);
  cursor.setDate(cursor.getDate() + 1);
  for (; cursor < end; cursor.setDate(cursor.getDate() + 1)) {
    const wd = cursor.getDay();
    if (wd !== 0 && wd !== 6) return false;
  }
  return true;
}

/** The strips shown under a QQQ chart: ABV/50, then ABV/200. */
export const BREADTH_MAS = [50, 200];

export interface BreadthLookups {
  /** Both series loaded -- false until then, and for good when the shared
   *  close data can't be read. */
  ok: boolean;
  /** ABV/50 and ABV/200 at the close before a day (see breadthBefore). */
  at50: (day: string) => number | null;
  at200: (day: string) => number | null;
}

const NO_BREADTH: BreadthLookups = { ok: false, at50: () => null, at200: () => null };

/** ABV/50 and ABV/200 lookups shared by everything that reads breadth at a
 *  trade's entry -- the Positions table's columns and its filter. */
export const breadthLookups = readable<BreadthLookups>(NO_BREADTH, (set) => {
  if (typeof window === "undefined") return;
  let live = true;
  Promise.all([loadBreadth(50), loadBreadth(200)])
    .then(([a, b]) => {
      if (live && a.ok && b.ok) set({ ok: true, at50: breadthBefore(a), at200: breadthBefore(b) });
    })
    .catch(() => {});
  return () => {
    live = false;
  };
});
