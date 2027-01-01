/**
 * The words for the chart's Extended marks (the coloured dots and the "C",
 * lib/indicators parabolicAlerts): the chip, its key and the hover line in
 * SymbolChart. On weekly candles everything is worked out on weeks, so the
 * texts say weeks.
 */
import type { OHLCVBar } from "$lib/api";
import { PARABOLIC_COLORS, parabolicAlerts, type ExtendedReading } from "$lib/indicators";

/** The dots, mildest first. `min` is the tier parabolicAlerts returns. */
export const EXTENDED_STEPS = [
  { min: 7, label: "7 to 8×", rule: "Starting to stretch. The lowest step, even though it's red." },
  { min: 8, label: "8 to 10×", rule: "Stretched." },
  { min: 10, label: "10 to 12×", rule: "Very stretched." },
  { min: 12, label: "12× or more", rule: "Extreme." },
].map((s) => ({ ...s, color: PARABOLIC_COLORS[s.min] }));
export type ExtendedStep = (typeof EXTENDED_STEPS)[number];

/** The dot a multiple gets, or null under the first step. */
export const extendedStep = (multiple: number): ExtendedStep | null =>
  EXTENDED_STEPS.findLast((s) => multiple >= s.min) ?? null;

/** One bar's marks and the numbers behind them. */
export interface ExtendedBar {
  time: string;
  close: number;
  reading: ExtendedReading;
  step: ExtendedStep | null;
  climax: boolean;
}

export interface ExtendedMarks {
  /** Aligned with the bars: what parabolicAlerts marks. */
  climax: boolean[];
  tier: (number | null)[];
  /** By date; a bar without MA 50 or ATR yet isn't in it. */
  byTime: Map<string, ExtendedBar>;
  /** The last bar, or null when it has no reading. */
  now: ExtendedBar | null;
  counts: Map<number, number>;
  climaxes: number;
  bars: number;
  noun: "day" | "week";
}

/** Whether these are weekly candles: a daily series has about 1.45
 *  calendar days a bar, a weekly one 7. */
function isWeekly(bars: OHLCVBar[]): boolean {
  if (bars.length < 2) return false;
  const span = Date.parse(bars[bars.length - 1].time) - Date.parse(bars[0].time);
  return span / 86_400_000 / (bars.length - 1) > 4;
}

export function extendedMarks(bars: OHLCVBar[]): ExtendedMarks {
  const { climax, tier, reading } = parabolicAlerts(bars);
  const byTime = new Map<string, ExtendedBar>();
  const counts = new Map<number, number>();
  bars.forEach((b, i) => {
    const r = reading[i];
    if (!r) return;
    const t = tier[i];
    if (t !== null) counts.set(t, (counts.get(t) ?? 0) + 1);
    const step = EXTENDED_STEPS.find((s) => s.min === t) ?? null;
    byTime.set(b.time, { time: b.time, close: b.close, reading: r, step, climax: climax[i] });
  });
  return {
    climax,
    tier,
    byTime,
    now: byTime.get(bars[bars.length - 1]?.time) ?? null,
    counts,
    climaxes: climax.filter(Boolean).length,
    bars: bars.length,
    noun: isWeekly(bars) ? "week" : "day",
  };
}

/** "9.4×", cut rather than rounded so 7.96 doesn't read as the next step's
 *  8.0; under MA 50 a multiple says nothing, so it says that instead. */
export const fmtMultiple = (r: Pick<ExtendedReading, "multiple">): string =>
  r.multiple < 0 ? "below MA 50" : `${(Math.floor(r.multiple * 10) / 10).toFixed(1)}×`;

/** "90% above MA 50, normal daily swing 5.7%" */
export const readingText = (r: ExtendedReading, noun: "day" | "week"): string =>
  `${Math.abs(r.abovePct).toFixed(0)}% ${r.abovePct < 0 ? "below" : "above"} MA 50, normal ${noun === "week" ? "weekly" : "daily"} swing ${r.atrPct.toFixed(1)}%`;

export const extendedAbout = (noun: "day" | "week"): string =>
  `How far the price has run above MA 50, counted in its own normal ${noun === "week" ? "weekly" : "daily"} swings (14-${noun} ATR). 10× means ten normal swings above it. Measured from each ${noun}'s high.`;

export const climaxRule = (noun: "day" | "week"): string =>
  `Climax ${noun}: at 5× or more, it closed higher than the ${noun} before, and the gap between open and close beat its average ${noun === "week" ? "weekly" : "daily"} range. A run can end on one.`;
