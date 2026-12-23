/**
 * Look of each "% of stocks above their N-day SMA" strip -- reference
 * lines, background washes and zone colours -- kept the same as
 * trading-dashboard's strips so a reading looks the same in both apps.
 */
export const RED = "#dc2626";
export const ORANGE = "#f59e0b";
export const GREEN = "#16a34a";
export const BLUE = "#2563eb";

export interface RefLine {
  price: number;
  color: string;
  width: 1 | 2;
  dashed: boolean;
}

export interface BreadthProfile {
  /** Fixed axis range -- the line never rescales to the data. */
  min: number;
  max: number;
  lines: RefLine[];
  /** Yellow wash at or above this reading; green wash at or below `washLow`. */
  washHigh: number;
  washLow: number;
  /** Fill above the 50 baseline; below it is always grey. */
  fillUp: string;
  /** Line colour for a reading. */
  zone: (v: number) => string;
}

const ABV50: BreadthProfile = {
  min: 0,
  max: 100,
  lines: [
    { price: 80, color: RED, width: 1, dashed: true },
    { price: 70, color: ORANGE, width: 1, dashed: true },
    { price: 50, color: RED, width: 2, dashed: false },
    { price: 30, color: ORANGE, width: 1, dashed: true },
    { price: 20, color: GREEN, width: 1, dashed: true },
  ],
  washHigh: 78,
  washLow: 20,
  fillUp: "rgba(37,99,235,0.13)",
  zone: (v) => (v >= 80 ? RED : v >= 70 ? ORANGE : v <= 20 ? GREEN : v <= 30 ? ORANGE : BLUE),
};

// Same levels and washes on purpose -- one reading of "stretched" and
// "washed out" across both strips. Only the neutral colour differs (red,
// not blue), so the two lines are told apart at a glance when stacked.
const ABV200: BreadthProfile = {
  ...ABV50,
  fillUp: "rgba(220,38,38,0.10)",
  zone: (v) => (v >= 80 ? RED : v >= 70 ? ORANGE : v <= 20 ? GREEN : v <= 30 ? ORANGE : RED),
};

/** Profile for an N-day window; anything but 200 gets the ABV/50 look. */
export function breadthProfile(ma: number): BreadthProfile {
  return ma === 200 ? ABV200 : ABV50;
}

/**
 * The same levels as the strips, for a reading shown as a number: only the
 * ones that mean something get a colour -- 80%+ stretched (red), 70-80 high
 * and 20-30 low (orange), 20% or less washed out (green). null in between.
 */
export function breadthLevelColor(v: number): string | null {
  return v >= 80 ? RED : v >= 70 ? ORANGE : v <= 20 ? GREEN : v <= 30 ? ORANGE : null;
}
