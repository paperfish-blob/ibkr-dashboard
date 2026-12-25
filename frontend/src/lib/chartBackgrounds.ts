/**
 * The backgrounds a chart can paint behind its candles, one colour per day.
 * Each entry names its zones for the legend's key and the hover readout,
 * and says how each bar is coloured; the chart's Background menu
 * (ChartBackgroundMenu) lists them. Adding a background is one entry here.
 *
 * Two so far: the Index MA Trend (lib/indicators indexMaTrend), one rule
 * per day, and Market Phases (lib/marketPhases), stretches of days.
 */
import type { OHLCVBar } from "$lib/api";
import { INDEX_MA_TREND_COLORS, indexMaTrend } from "$lib/indicators";
import { marketPhases } from "$lib/marketPhases";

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
  /** Text colour for its name: on the chart (spans only) and in the
   *  Positions table's QQQ pills. */
  ink?: string;
  /** A shorter name for the Positions table, where the label is too long. */
  short?: string;
}

/** A stretch of bars in one zone: indexes into the bars painted, both
 *  included. Its move is from the close of the bar before `from`. */
export interface BackgroundSpan {
  from: number;
  to: number;
  zone: string;
}

/** What a background paints: each bar's zone key (undefined for none) and,
 *  for a background made of stretches, the stretches themselves. */
export interface BackgroundPaint {
  zones: (string | undefined)[];
  spans?: BackgroundSpan[];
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
  paint: (bars: OHLCVBar[]) => BackgroundPaint;
  /** Worked out on daily bars even on a weekly chart, where each week then
   *  takes the zone of its last day. */
  daily?: boolean;
  /** Spans this many bars or longer carry their name, move and length on
   *  the chart. */
  labelMinBars?: number;
}

export type ChartBackgroundId = "indexMaTrend" | "marketPhases";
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
      ink: "#1769c2",
      color: C.powertrend,
      swatch: "rgba(33, 149, 243, 0.22)",
      label: "Power trend",
      rule: "Close above EMA 20 and MA 200, with EMA 20 above MA 50 above MA 200.",
    },
    {
      key: "trend",
      ink: "#2e7d32",
      color: C.trend,
      swatch: "rgba(76, 175, 79, 0.28)",
      label: "Uptrend",
      rule: "Close above EMA 20 and MA 50, and EMA 9 above EMA 20.",
    },
    {
      key: "crossUp50",
      ink: "#1d4ed8",
      short: "9/20 × MA 50",
      color: C.crossUp50,
      swatch: "rgba(37, 99, 235, 0.55)",
      label: "9/20 cross above MA 50",
      rule: "EMA 9 crossed above EMA 20 that day, with the close above MA 50.",
    },
    {
      key: "crossUp",
      ink: "#2e7d32",
      color: C.crossUp,
      swatch: C.crossUp,
      label: "9/20 cross",
      rule: "EMA 9 crossed above EMA 20 that day, before MA 50 exists (the first 50 days of data).",
    },
    {
      key: "below50",
      ink: "#d32f2f",
      color: C.below50,
      swatch: "rgba(255, 82, 82, 0.22)",
      label: "Below MA 50",
      rule: "Close under MA 50. Beats every other rule.",
    },
  ],
  noZone: { label: "No colour", rule: "Above MA 50, but neither trend rule matches." },
  paint: (bars) => ({ zones: indexMaTrend(bars) }),
};

/** Phase colours, from the script; painted at its 80% transparency. */
const PHASE_INK = {
  strongUp: "#14632e",
  up: "#2e9e52",
  rallyBelow200: "#1d4ed8",
  sideways: "#64748b",
  pullback: "#eab308",
  correction: "#f97316",
  downtrend: "#dc2626",
  crash: "#6b1024",
};
function tint(hex: string, alpha: number): string {
  const v = (i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `rgba(${v(1)}, ${v(3)}, ${v(5)}, ${alpha})`;
}
function phaseZone(key: keyof typeof PHASE_INK, label: string, rule: string): BackgroundZone {
  const ink = PHASE_INK[key];
  return { key, color: tint(ink, 0.2), swatch: tint(ink, 0.55), label, rule, ink };
}

export const MARKET_PHASES: ChartBackground = {
  id: "marketPhases",
  name: "Market Phases",
  summary: "Uptrends, sideways, pullbacks, corrections, crashes",
  about:
    "Each move of 8% or more on the closes starts a new trend; trends under 10 days fold into the move around them unless they moved 20%. Sideways stretches are cut out of them. Redrawn from the whole history each day, so the latest phase can still change.",
  zones: [
    phaseZone("strongUp", "Strong uptrend", "Up move of 10%+ with 85%+ of its closes above EMA 20, ending above MA 200."),
    phaseZone("up", "Uptrend", "Up move ending above MA 200 that isn't strong."),
    phaseZone("rallyBelow200", "Rally below MA 200", "Up move ending under MA 200."),
    phaseZone("sideways", "Sideways", "Closes within an 8% range for 30+ days, ending within 2% of where they began."),
    phaseZone("pullback", "Pullback", "Down move of less than 10%."),
    phaseZone("correction", "Correction", "Down move of 10% to 20%."),
    phaseZone("downtrend", "Downtrend", "Down move of 20%+ lasting more than 60 days."),
    phaseZone("crash", "Crash", "Down move of 20%+ within 60 days."),
  ],
  noZone: { label: "No phase", rule: "Before MA 200 exists, in the first 200 days of prices loaded." },
  paint: (bars) => {
    const spans = marketPhases(bars).map((s) => ({ from: s.from, to: s.to, zone: s.phase as string }));
    const zones = new Array<string | undefined>(bars.length).fill(undefined);
    for (const s of spans) for (let i = s.from; i <= s.to; i++) zones[i] = s.zone;
    return { zones, spans };
  },
  daily: true,
  labelMinBars: 15,
};

export const CHART_BACKGROUNDS: ChartBackground[] = [INDEX_MA_TREND, MARKET_PHASES];

/** The background for a stored choice; null for none, or one no longer
 *  offered. */
export function chartBackground(choice: ChartBackgroundChoice | null | undefined): ChartBackground | null {
  return CHART_BACKGROUNDS.find((b) => b.id === choice) ?? null;
}

/** A zone of a background by its key; null for none. */
export function zoneOf(bg: ChartBackground, key: string | undefined): BackgroundZone | null {
  return (key && bg.zones.find((z) => z.key === key)) || null;
}

/** A move in %, signed: "+3.1%", "−19.9%". */
export const fmtMove = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
