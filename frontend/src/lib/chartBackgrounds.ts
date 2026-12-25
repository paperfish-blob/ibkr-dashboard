/**
 * The backgrounds a chart can paint behind its candles, one colour per day.
 * Each entry names its zones for the legend's key and the hover readout,
 * and says how each bar is coloured; the chart's Background menu
 * (ChartBackgroundMenu) lists them. Adding a background is one entry here.
 *
 * For now there is one: the Index MA Trend (lib/indicators indexMaTrend).
 */
import type { OHLCVBar } from "$lib/api";
import { INDEX_MA_TREND_COLORS, indexMaTrend } from "$lib/indicators";

/** One colour of a background: what it's called and when a day gets it. */
export interface BackgroundZone {
  key: string;
  /** What's painted on the chart. */
  color: string;
  /** A stronger version for the key's and readout's swatch: the painted
   *  tints are too faint to read at 14px. */
  swatch: string;
  label: string;
  rule: string;
}

export interface ChartBackground {
  id: ChartBackgroundId;
  name: string;
  /** One line for the menu. */
  summary: string;
  /** The key's intro: how the colours are decided. */
  about: string;
  /** In the key's order. */
  zones: BackgroundZone[];
  /** For a day no rule colours. */
  noZone: { label: string; rule: string };
  /** Each bar's zone key, or undefined for none. */
  classify: (bars: OHLCVBar[]) => (string | undefined)[];
}

export type ChartBackgroundId = "indexMaTrend";
/** What the menu stores: a background, or none at all. */
export type ChartBackgroundChoice = ChartBackgroundId | "none";

const C = INDEX_MA_TREND_COLORS;

export const INDEX_MA_TREND: ChartBackground = {
  id: "indexMaTrend",
  name: "Index MA Trend",
  summary: "Trend from the close and EMA 9 / EMA 20 / MA 50 / MA 200",
  about:
    "From the close and the four averages on the chart, one colour per day. When two rules match, the later one wins: Below MA 50 beats all.",
  zones: [
    {
      key: "powertrend",
      color: C.powertrend,
      swatch: "rgba(33, 149, 243, 0.22)",
      label: "Power trend",
      rule: "Close above EMA 20 and MA 200, with EMA 20 above MA 50 above MA 200.",
    },
    {
      key: "trend",
      color: C.trend,
      swatch: "rgba(76, 175, 79, 0.28)",
      label: "Uptrend",
      rule: "Close above EMA 20 and MA 50, and EMA 9 above EMA 20.",
    },
    {
      key: "crossUp50",
      color: C.crossUp50,
      swatch: "rgba(37, 99, 235, 0.55)",
      label: "9/20 cross above MA 50",
      rule: "EMA 9 crossed above EMA 20 that day, with the close above MA 50.",
    },
    {
      key: "crossUp",
      color: C.crossUp,
      swatch: C.crossUp,
      label: "9/20 cross",
      rule: "EMA 9 crossed above EMA 20 that day, before MA 50 exists (the first 50 days of data).",
    },
    {
      key: "below50",
      color: C.below50,
      swatch: "rgba(255, 82, 82, 0.22)",
      label: "Below MA 50",
      rule: "Close under MA 50. Beats every other rule.",
    },
  ],
  noZone: { label: "No colour", rule: "Above MA 50, but neither trend rule matches." },
  classify: indexMaTrend,
};

export const CHART_BACKGROUNDS: ChartBackground[] = [INDEX_MA_TREND];

/** The background for a stored choice; null for none, or one no longer
 *  offered. */
export function chartBackground(choice: ChartBackgroundChoice | null | undefined): ChartBackground | null {
  return CHART_BACKGROUNDS.find((b) => b.id === choice) ?? null;
}
