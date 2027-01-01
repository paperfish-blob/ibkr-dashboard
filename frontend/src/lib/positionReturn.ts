/**
 * A position's return: its realized P&L as a % of what it cost to open --
 * every entry leg's quantity × price, gross of commission, like the P&L
 * itself. Only for a closed position whose entries are all known: a
 * carry-in opened before the fetched range has no entry price, and an
 * open one isn't finished, so neither has a return.
 */
import { num } from "$lib/format";
import type { Position } from "$lib/api";

/** What the position cost to open, or null when it can't be known. */
export function entryCost(p: Position): number | null {
  if (p.is_carry_in || p.entry_legs.length === 0) return null;
  let cost = 0;
  for (const leg of p.entry_legs) {
    if (leg.price === null) return null;
    cost += Math.abs(num(leg.quantity)) * num(leg.price);
  }
  return cost > 0 ? cost : null;
}

/** Realized P&L ÷ entry cost, in percent; null when it has none. */
export function positionReturn(p: Position): number | null {
  if (p.is_open || p.realized_pnl === null) return null;
  const cost = entryCost(p);
  return cost === null ? null : (num(p.realized_pnl) / cost) * 100;
}

/** "+5.2%" / "−1.9%". */
export function fmtReturn(ret: number): string {
  return signed1(ret, "%");
}

/**
 * 1R on the Positions Stats page: the average loss, in dollars, of the
 * given closed positions -- the same sum as the Avg R:R on the Monthly
 * card (avg win $ ÷ avg loss $), so measured in R the average loss sits at
 * −1R and the average win at that R:R. Null when none of them lost.
 */
export function averageLoss(ps: Position[]): number | null {
  let sum = 0;
  let n = 0;
  for (const p of ps) {
    const pnl = p.realized_pnl === null ? 0 : num(p.realized_pnl);
    if (pnl < 0) {
      sum -= pnl;
      n += 1;
    }
  }
  return n ? sum / n : null;
}

/** "+2.3R" / "−1.0R". */
export function fmtR(r: number): string {
  return signed1(r, "R");
}

/** "+1.6 ADR" / "−0.4 ADR": a return ÷ the stock's ADR%, so 1 ADR is a
 *  move as big as its normal day. */
export function fmtAdr(v: number): string {
  return signed1(v, " ADR");
}

/** One decimal with its sign; one that rounds to zero shows none. */
function signed1(v: number, suffix: string): string {
  const s = Math.abs(v).toFixed(1);
  if (s === "0.0") return `0.0${suffix}`;
  return `${v > 0 ? "+" : "−"}${s}${suffix}`;
}
