/**
 * The months along a monthly chart (PhaseMonthly, NewPerDay): every month
 * from the first to the last, empty ones too -- but a run of GAP_MIN or more
 * months with nothing in them folds away, marked on the month after it
 * (gapBefore), so years without trading don't fill the chart.
 */
export const GAP_MIN = 3;

export interface MonthAxis {
  /** "2026-06", oldest first. */
  list: string[];
  /** The month after a folded run -> how many months it folded. */
  gapBefore: Map<string, number>;
}

export function monthAxis(used: Set<string>): MonthAxis {
  const out: MonthAxis = { list: [], gapBefore: new Map() };
  if (!used.size) return out;
  const sorted = [...used].sort();
  const hi = sorted[sorted.length - 1];
  let [y, m] = sorted[0].split("-").map(Number);
  let run: string[] = [];
  for (let s = sorted[0]; s <= hi; s = `${y}-${String(m).padStart(2, "0")}`) {
    if (used.has(s)) {
      if (run.length >= GAP_MIN) out.gapBefore.set(s, run.length);
      else out.list.push(...run);
      run = [];
      out.list.push(s);
    } else run.push(s);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** "Jun". */
export const fmtMonthShort = (month: string): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" });

/** "June 2026". */
export const fmtMonthLong = (month: string): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
