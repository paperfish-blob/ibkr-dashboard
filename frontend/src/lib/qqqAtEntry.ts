/**
 * QQQ on a trade's day, for the Positions table's QQQ MA trend and QQQ
 * phase columns: the same Index MA Trend and Market Phases the index charts
 * paint behind their candles (lib/chartBackgrounds), read off for one day.
 *
 * The MA trend only uses that day's averages, so it never changes later.
 * Market Phases are redrawn from the whole history, so a day's phase has
 * two answers: as it looked on the day (worked out from the closes up to
 * it) and as it's drawn today. Both are given.
 *
 * One request for QQQ's daily bars, as far back as the server goes, shared
 * by every table on the page and kept for the session.
 */
import { readable } from "svelte/store";
import { api, type OHLCVBar, type Position } from "$lib/api";
import { onlyWeekendBetween } from "$lib/breadth";
import { INDEX_MA_TREND, MARKET_PHASES, zoneOf, type BackgroundZone } from "$lib/chartBackgrounds";
import { indexMaTrend } from "$lib/indicators";
import { marketPhases, type PhaseSpan } from "$lib/marketPhases";
import type { PhaseView } from "$lib/stores";

/** The server's longest lookback (server.py, /api/market-data/ohlcv). */
const LOOKBACK_DAYS = 3650;

/** A day's phase. `day` counts from the phase's first day (1 = its first);
 *  `move` is QQQ's % change from the close before the phase began to that
 *  day's close. */
export interface PhaseOnDay {
  /** null before MA 200 exists. */
  zone: BackgroundZone | null;
  day: number;
  move: number;
}
/** As drawn today: also how long the phase lasted, and whether it's the
 *  one still running. */
export interface PhaseDrawn extends PhaseOnDay {
  days: number;
  open: boolean;
}

export interface QqqAtEntry {
  /** QQQ loaded -- false until then, and for good if it can't be. */
  ok: boolean;
  /** The Index MA Trend zone that day (null for "No colour"); undefined
   *  for a day QQQ has no close for. */
  trendOn: (day: string) => BackgroundZone | null | undefined;
  /** The phase that day as it looked then; undefined for no close. */
  phaseThen: (day: string) => PhaseOnDay | undefined;
  /** The phase that day as drawn today; undefined for no close. */
  phaseDrawn: (day: string) => PhaseDrawn | undefined;
}

const NONE: QqqAtEntry = { ok: false, trendOn: () => undefined, phaseThen: () => undefined, phaseDrawn: () => undefined };

function spanAt(spans: PhaseSpan[], i: number): PhaseSpan | undefined {
  return spans.find((s) => s.from <= i && i <= s.to);
}

function lookups(bars: OHLCVBar[]): QqqAtEntry {
  const closes = bars.map((b) => b.close);
  const last = bars.at(-1)?.time ?? "";
  /** The bar of a day: its own, or the last one before it -- unless the
   *  day is past QQQ's last close by more than a weekend. */
  const indexOf = (day: string): number | undefined => {
    let lo = 0;
    let hi = bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].time <= day) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0) return undefined;
    if (day > last && !onlyWeekendBetween(last, day)) return undefined;
    return lo - 1;
  };
  const moveTo = (s: PhaseSpan, i: number) => (closes[i] / closes[Math.max(0, s.from - 1)] - 1) * 100;
  const onDay = (s: PhaseSpan | undefined, i: number): PhaseOnDay =>
    s
      ? { zone: zoneOf(MARKET_PHASES, s.phase), day: i - s.from + 1, move: moveTo(s, i) }
      : { zone: null, day: 0, move: 0 };

  const trend = indexMaTrend(bars);
  const drawn = marketPhases(bars);
  // Worked out again from the closes up to each day asked for, once.
  const then = new Map<number, PhaseOnDay>();

  return {
    ok: true,
    trendOn: (day) => {
      const i = indexOf(day);
      return i === undefined ? undefined : zoneOf(INDEX_MA_TREND, trend[i]);
    },
    phaseThen: (day) => {
      const i = indexOf(day);
      if (i === undefined) return undefined;
      let p = then.get(i);
      if (!p) {
        p = onDay(spanAt(marketPhases(bars.slice(0, i + 1)), i), i);
        then.set(i, p);
      }
      return p;
    },
    phaseDrawn: (day) => {
      const i = indexOf(day);
      if (i === undefined) return undefined;
      const s = spanAt(drawn, i);
      return { ...onDay(s, i), days: s ? s.to - s.from + 1 : 0, open: !!s && s === drawn.at(-1) };
    },
  };
}

/** The QQQ market phase a position was opened in, as `view` sees it: the
 *  phase's key, null on a day before MA 200 exists, undefined when the
 *  entry day isn't known (a carry-in) or QQQ has no close for it. */
export function phaseKeyOf(p: Position, view: PhaseView, q: QqqAtEntry): string | null | undefined {
  if (!p.open_date) return undefined;
  const on = view === "then" ? q.phaseThen(p.open_date) : q.phaseDrawn(p.open_date);
  return on === undefined ? undefined : (on.zone?.key ?? null);
}

/** Kept for the session; a failure isn't, so the next table retries. */
let load: Promise<QqqAtEntry> | null = null;
function loadQqq(): Promise<QqqAtEntry> {
  if (!load) {
    load = api.marketDataOhlcv("QQQ", LOOKBACK_DAYS).then((r) => {
      if (!r.ok || !r.bars.length) throw new Error(r.error || "no QQQ bars");
      return lookups(r.bars);
    });
    load.catch(() => (load = null));
  }
  return load;
}

export const qqqAtEntry = readable<QqqAtEntry>(NONE, (set) => {
  if (typeof window === "undefined") return;
  let live = true;
  loadQqq()
    .then((q) => {
      if (live) set(q);
    })
    .catch(() => {});
  return () => {
    live = false;
  };
});
