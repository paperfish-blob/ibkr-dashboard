import type { OHLCVBar } from "$lib/api";
import { parseISODay } from "$lib/format";

/** The side panel's chart timeframe: daily or weekly candles. */
export type Timeframe = "D" | "W";

/** Monday of the week a "YYYY-MM-DD" day falls in, as "YYYY-MM-DD". */
function weekOf(day: string): string {
  const d = parseISODay(day);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Daily bars (oldest first) rolled up into one bar per Monday-to-Friday
 * week. Each weekly bar is dated by the week's last trading day, so
 * anything keyed by a daily date still lands on it: the ABV strips read
 * that day's close (the week's last reading), and an entry line's "first
 * bar on or after the fill" is the fill's own week.
 */
export function toWeeklyBars(bars: OHLCVBar[]): OHLCVBar[] {
  const out: OHLCVBar[] = [];
  let week = "";
  for (const b of bars) {
    const w = weekOf(b.time);
    const cur = out[out.length - 1];
    if (cur && w === week) {
      cur.time = b.time;
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume;
    } else {
      week = w;
      out.push({ ...b });
    }
  }
  return out;
}

/** The time of the bar a day belongs to: the first bar on or after it
 *  (its own day, or its week's bar on a weekly chart) -- the last bar for
 *  a day past the end, so a trade still open today has somewhere to sit. */
export function barTimeOf(day: string, bars: OHLCVBar[]): string {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time < day) lo = mid + 1;
    else hi = mid;
  }
  return lo < bars.length ? bars[lo].time : (bars[bars.length - 1]?.time ?? day);
}
