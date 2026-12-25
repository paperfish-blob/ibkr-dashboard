/**
 * Market Phases: the "QQQ market phases" TradingView script, ported with
 * its default settings. It splits an index's daily closes into phases --
 * strong uptrend, uptrend, rally below MA 200, sideways, pullback,
 * correction, downtrend, crash -- so every day after the MA 200 exists has
 * exactly one. lib/chartBackgrounds paints them behind the index charts.
 *
 * How it decides, as in the script:
 * 1. Turning points: a reversal of REVERSAL on the closes ends a trend and
 *    starts the next one (a zigzag).
 * 2. A trend shorter than MIN_DAYS folds into the bigger move around it,
 *    unless it moved BIG_MOVE or more.
 * 3. Each trend is named by its direction and size (see the rules below).
 * 4. Sideways stretches inside a trend are cut out of it: closes within
 *    SIDEWAYS_RANGE of each other for SIDEWAYS_DAYS or more, ending within
 *    SIDEWAYS_NET of where they began, longest first.
 *
 * It's worked out again from the whole history every time, like the
 * script, so the latest phase can still change: an uptrend still running
 * becomes a pullback once the index falls REVERSAL from its top.
 */
import type { OHLCVBar } from "$lib/api";
import { calcEMA, calcSMA } from "$lib/indicators";

// The script's defaults.
const REVERSAL = 0.08;
const MIN_DAYS = 10;
const BIG_MOVE = 0.2;
const STRONG_UP_PCT = 10;
const STRONG_ABOVE_EMA = 0.85;
const CORRECTION_PCT = 10;
const DOWN_PCT = 20;
const CRASH_DAYS = 60;
const SIDEWAYS_RANGE = 0.08;
const SIDEWAYS_NET = 0.02;
const SIDEWAYS_DAYS = 30;

export type MarketPhase =
  | "strongUp"
  | "up"
  | "rallyBelow200"
  | "sideways"
  | "pullback"
  | "correction"
  | "downtrend"
  | "crash";

/** One phase: bars `from` to `to` (indexes into the bars given, both
 *  included). Its move is measured from the close of the bar before
 *  `from`, where the previous phase ended. */
export interface PhaseSpan {
  from: number;
  to: number;
  phase: MarketPhase;
}

const TOP = 1;
const BOTTOM = 0;
const OPEN_END = 2;

export function marketPhases(bars: OHLCVBar[]): PhaseSpan[] {
  const C = bars.map((b) => b.close);
  const n = C.length;
  if (n < 2) return [];
  const ema20 = calcEMA(C, 20);
  const ma200 = calcSMA(C, 200);

  // Per bar: running count of closes above EMA 20; above MA 200 (1), below
  // (0) or not yet known (-1); the furthest end of a sideways stretch that
  // starts there (-1 for none).
  const above = new Array<number>(n);
  const up200 = new Array<number>(n);
  const sideEnd = new Array<number>(n).fill(-1);
  const pivots: number[] = [];
  const kinds: number[] = [];
  let zHi = 0;
  let zLo = 0;
  let zDir = 0;

  for (let m = 0; m < n; m++) {
    const close = C[m];
    const e = ema20[m];
    const s = ma200[m];
    above[m] = (m > 0 ? above[m - 1] : 0) + (e !== null && close > e ? 1 : 0);
    up200[m] = s === null ? -1 : close > s ? 1 : 0;
    if (m === 0) continue;

    // Turning points.
    if (zDir >= 0 && close > C[zHi]) zHi = m;
    if (zDir <= 0 && close < C[zLo]) zLo = m;
    if (zDir >= 0 && close <= C[zHi] * (1 - REVERSAL)) {
      pivots.push(zHi);
      kinds.push(TOP);
      zDir = -1;
      zLo = m;
    } else if (zDir <= 0 && close >= C[zLo] * (1 + REVERSAL)) {
      pivots.push(zLo);
      kinds.push(BOTTOM);
      zDir = 1;
      zHi = m;
    }

    // Every sideways stretch ending here: closes in range, back near the start.
    let hi = close;
    let lo = close;
    for (let p = m - 1; p >= 0; p--) {
      const v = C[p];
      hi = Math.max(hi, v);
      lo = Math.min(lo, v);
      if (hi / lo - 1 > SIDEWAYS_RANGE) break;
      if (m - p >= SIDEWAYS_DAYS && Math.abs(close / v - 1) <= SIDEWAYS_NET) sideEnd[p + 1] = m;
    }
  }
  if (!pivots.length) return [];

  // The furthest end of a sideways stretch starting at i that stops by b.
  const sidewaysEnd = (i: number, b: number): number => {
    let res = sideEnd[i];
    if (res > b) {
      res = -1;
      const p0 = C[i - 1];
      let hi = p0;
      let lo = p0;
      for (let j = i; j <= b; j++) {
        const v = C[j];
        hi = Math.max(hi, v);
        lo = Math.min(lo, v);
        if (hi / lo - 1 > SIDEWAYS_RANGE) break;
        if (j - i + 1 >= SIDEWAYS_DAYS && Math.abs(v / p0 - 1) <= SIDEWAYS_NET) res = j;
      }
    }
    return res;
  };

  // Whether bars a and b are the lowest and highest close between them
  // (highest and lowest, for a fall).
  const clean = (a: number, b: number, rising: boolean): boolean => {
    const ca = C[a];
    const cb = C[b];
    for (let j = a; j <= b; j++) {
      const v = C[j];
      if (rising ? v < ca || v > cb : v > ca || v < cb) return false;
    }
    return true;
  };

  const P = pivots.slice();
  const K = kinds.slice();
  const last = n - 1;
  if (P[P.length - 1] < last) {
    P.push(last);
    K.push(OPEN_END);
  }

  // Fold trends shorter than MIN_DAYS into the move around them, shortest first.
  let again = true;
  while (again) {
    again = false;
    const legs = P.length - 1;
    const tried = new Array<boolean>(Math.max(legs, 0)).fill(false);
    let search = legs > 0;
    while (search) {
      let bj = -1;
      let bn = 0;
      let bc = 0;
      for (let j = 0; j < legs; j++) {
        if (tried[j] || K[j + 1] === OPEN_END) continue;
        const len = P[j + 1] - P[j];
        const ch = Math.abs(C[P[j + 1]] / C[P[j]] - 1);
        if (len < MIN_DAYS && ch < BIG_MOVE && (bj < 0 || len < bn || (len === bn && ch < bc))) {
          bj = j;
          bn = len;
          bc = ch;
        }
      }
      if (bj < 0) {
        search = false;
        continue;
      }
      tried[bj] = true;
      let br = -1;
      let bs = 0;
      for (let r = bj - 1; r <= bj + 1; r++) {
        if (r - 1 < 0 || r + 2 >= P.length) continue;
        if (K[r + 1] === OPEN_END || K[r + 2] === OPEN_END) continue;
        if (!clean(P[r - 1], P[r + 2], K[r - 1] === BOTTOM)) continue;
        const s = Math.abs(C[P[r + 1]] / C[P[r]] - 1);
        if (br < 0 || s < bs) {
          br = r;
          bs = s;
        }
      }
      if (br >= 0) {
        P.splice(br, 2);
        K.splice(br, 2);
        again = true;
        search = false;
      }
    }
  }

  // Name each trend, then cut its sideways stretches out of it.
  const out: PhaseSpan[] = [];
  for (let q = 0; q < P.length - 1; q++) {
    const a = P[q];
    const b = P[q + 1];
    const len = b - a;
    const ch = (C[b] / C[a] - 1) * 100;
    const aboveShare = (above[b] - above[a]) / len;
    let phase: MarketPhase;
    if (K[q] === BOTTOM) {
      phase = up200[b] !== 1 ? "rallyBelow200" : aboveShare >= STRONG_ABOVE_EMA && ch >= STRONG_UP_PCT ? "strongUp" : "up";
    } else {
      phase = ch > -CORRECTION_PCT ? "pullback" : ch > -DOWN_PCT ? "correction" : len <= CRASH_DAYS ? "crash" : "downtrend";
    }
    // Before the MA 200 exists there's no telling, so no phase.
    if (up200[b] < 0) continue;

    const side: [number, number][] = [];
    const stack: [number, number][] = [[a + 1, b]];
    while (stack.length) {
      const [x, y] = stack.pop()!;
      let ba = -1;
      let bb = -1;
      if (y - x + 1 >= SIDEWAYS_DAYS) {
        for (let i = x; i <= y - SIDEWAYS_DAYS + 1; i++) {
          if (sideEnd[i] < 0) continue;
          const e = sidewaysEnd(i, y);
          if (e >= 0 && (ba < 0 || e - i > bb - ba)) {
            ba = i;
            bb = e;
          }
        }
      }
      if (ba >= 0) {
        let at = 0;
        while (at < side.length && side[at][0] < ba) at++;
        side.splice(at, 0, [ba, bb]);
        stack.push([x, ba - 1], [bb + 1, y]);
      }
    }
    let beg = a + 1;
    for (const [sa, sb] of side) {
      if (sa > beg) out.push({ from: beg, to: sa - 1, phase });
      out.push({ from: sa, to: sb, phase: "sideways" });
      beg = sb + 1;
    }
    if (beg <= b) out.push({ from: beg, to: b, phase });
  }
  return out;
}
