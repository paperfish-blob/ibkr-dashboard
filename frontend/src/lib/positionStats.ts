/**
 * Whole-trade figures derived from a position's own legs -- average exit,
 * return, hold time -- shared by the side panel's header and its
 * at-a-glance card so the two can never disagree.
 */
import { num } from "$lib/format";
import type { Position, PositionLeg } from "$lib/api";

export interface ExitSummary {
  /** Shares closed so far, absolute. */
  exitQty: number;
  /** Sum of price × qty over exits that have a price. */
  proceeds: number;
  /** Quantity-weighted average exit price; null with no priced exit. */
  avgExit: number | null;
  /** Average exit vs the position's own entry price, in the trade's
   *  direction (a short that covered lower is positive); null for a
   *  carry-in (no known entry) or before any exit. */
  returnPct: number | null;
}

export function exitSummary(position: Position): ExitSummary {
  let exitQty = 0;
  let pricedQty = 0;
  let proceeds = 0;
  for (const leg of position.exit_legs) {
    const q = Math.abs(num(leg.quantity));
    exitQty += q;
    if (leg.price !== null) {
      pricedQty += q;
      proceeds += q * num(leg.price);
    }
  }
  const avgExit = pricedQty > 0 ? proceeds / pricedQty : null;
  const entry = position.entry_price !== null ? num(position.entry_price) : null;
  return { exitQty, proceeds, avgExit, returnPct: priceMovePct(entry, avgExit, position.direction) };
}

/** One price against the entry, in the trade's direction: +10% means the
 *  move made money whether the position is long or short. */
export function priceMovePct(entry: number | null, price: number | null, direction: string): number | null {
  if (entry === null || price === null || entry === 0) return null;
  const raw = (price - entry) / entry;
  return (direction === "short" ? -raw : raw) * 100;
}

export function fmtPct(v: number, digits = 1): string {
  const s = Math.abs(v).toFixed(digits);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${s}%`;
}

function legStamp(leg: PositionLeg): number {
  return new Date(`${leg.trade_date}T${leg.trade_time || "00:00:00"}`).getTime();
}

/**
 * "held 26 h" / "held 12 days" for a closed trade, "open 5 days" for one
 * still open. Times come straight off the statement (no timezone), so a
 * closed trade's span compares two of its own stamps; an open one counts
 * calendar days to today instead of mixing in the browser's clock time.
 */
export function holdText(position: Position): string | null {
  const entries = position.is_carry_in ? [] : position.entry_legs;
  if (!entries.length) return null;
  const first = Math.min(...entries.map(legStamp));
  if (position.is_open) {
    const start = new Date(`${entries[0].trade_date}T00:00:00`);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.max(0, Math.round((today.getTime() - start.getTime()) / 86_400_000));
    return `open ${days} day${days === 1 ? "" : "s"}`;
  }
  if (!position.exit_legs.length) return null;
  const last = Math.max(...position.exit_legs.map(legStamp));
  const hours = (last - first) / 3_600_000;
  if (hours < 48) return `held ${Math.max(1, Math.round(hours))} h`;
  const days = Math.round(hours / 24);
  return `held ${days} days`;
}

/** Extended-hours tag for a fill time, assuming the statement's clock is
 *  US Eastern (IBKR's own default for US listings). */
export function sessionTag(time: string): "Pre-mkt" | "After-hrs" | null {
  if (!time) return null;
  if (time < "09:30:00") return "Pre-mkt";
  if (time >= "16:00:00") return "After-hrs";
  return null;
}

/** An order's short label: E1, E2... for entries; for exits W (a profit)
 *  or L (a loss) plus the exit's place in time order, so W1 W2 L3 still
 *  counts 1, 2, 3. A break-even exit keeps a neutral X. */
export function legTag(kind: "entry" | "exit", n: number, pnl: number): string {
  if (kind === "entry") return `E${n}`;
  return `${pnl > 0 ? "W" : pnl < 0 ? "L" : "X"}${n}`;
}

/** Marker colour for an order on the chart: entries by side (as before),
 *  exits green for a win and red for a loss. */
export function legColor(kind: "entry" | "exit", isSell: boolean, pnl: number): string {
  if (kind === "entry") return isSell ? "#ef4444" : "#5b6cff";
  return pnl > 0 ? "#22c55e" : pnl < 0 ? "#ef4444" : "#9ca3af";
}
