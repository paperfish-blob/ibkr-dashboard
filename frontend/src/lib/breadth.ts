import { api, type BreadthHistoryResponse } from "$lib/api";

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
