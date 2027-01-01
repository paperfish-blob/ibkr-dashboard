/**
 * Data stores. Follows ui-reference/src/lib/stores.ts: a writable per feed,
 * plus a refresh function that flags loading, catches into an error store,
 * and always clears loading in a finally.
 */

import { get, writable, type Writable } from "svelte/store";
import { browser } from "$app/environment";
import type { Timeframe } from "$lib/timeframe";
import type { ChartBackgroundChoice } from "$lib/chartBackgrounds";
import {
  api,
  type CarryInMode,
  type HistoryStatus,
  type PnLResponse,
  type PositionsResponse,
  type TransactionsResponse,
} from "./api";

/** A writable mirrored into localStorage. Key convention: ibkr.<page>.<thing>. */
function persisted<T>(key: string, initial: T): Writable<T> {
  let start = initial;
  if (browser) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) start = JSON.parse(raw) as T;
    } catch {
      // Corrupt value -- fall back to the default rather than throwing on boot.
    }
  }
  const store = writable<T>(start);
  if (browser) {
    store.subscribe((v) => {
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {
        // Quota exceeded / private mode -- the store still works in memory.
      }
    });
  }
  return store;
}

// ── P&L ───────────────────────────────────────────────────────────────────────

export const pnl = writable<PnLResponse | null>(null);
export const pnlLoading = writable(true);
export const pnlError = writable<string | null>(null);

export async function refreshPnL(): Promise<void> {
  pnlError.set(null);
  try {
    pnl.set(await api.pnl(get(period)));
  } catch (e) {
    pnlError.set(e instanceof Error ? e.message : "Failed to load P&L");
  } finally {
    pnlLoading.set(false);
  }
}

// ── Transactions ──────────────────────────────────────────────────────────────

export const transactions = writable<TransactionsResponse | null>(null);
export const transactionsLoading = writable(true);
export const transactionsError = writable<string | null>(null);

export async function refreshTransactions(): Promise<void> {
  transactionsError.set(null);
  try {
    transactions.set(await api.transactions(get(period)));
  } catch (e) {
    transactionsError.set(e instanceof Error ? e.message : "Failed to load transactions");
  } finally {
    transactionsLoading.set(false);
  }
}

// ── Positions ─────────────────────────────────────────────────────────────────

export const positions = writable<PositionsResponse | null>(null);
export const positionsLoading = writable(true);
export const positionsError = writable<string | null>(null);

/** The shared response every positions page but Positions reads: every
 *  position, carry-ins included -- each page hides them itself where it
 *  needs to (lib/positionFilters carryInMatches). */
export async function refreshPositions(): Promise<void> {
  positionsError.set(null);
  try {
    positions.set(await api.positions(get(period), "include"));
  } catch (e) {
    positionsError.set(e instanceof Error ? e.message : "Failed to load positions");
  } finally {
    positionsLoading.set(false);
  }
}

/** A page's own positions response, whose carry-ins the API filters
 *  (carry_in, lib/positionFilters carryInModeFor). Each call is numbered:
 *  an answer older than the latest call is dropped, so a quick toggle --
 *  or the poll overlapping a switch -- can't land the set the page no
 *  longer asks for. */
function positionsFeed() {
  const data = writable<PositionsResponse | null>(null);
  const loading = writable(true);
  const error = writable<string | null>(null);
  let latest = 0;
  async function refresh(carryIn: CarryInMode): Promise<void> {
    const call = ++latest;
    try {
      const res = await api.positions(get(period), carryIn);
      if (call !== latest) return;
      data.set(res);
      error.set(null);
    } catch (e) {
      if (call !== latest) return;
      error.set(e instanceof Error ? e.message : "Failed to load positions");
    } finally {
      if (call === latest) loading.set(false);
    }
  }
  return { data, loading, error, refresh };
}

/** The Positions page's own response. */
const positionsPageFeed = positionsFeed();
export const positionsPage = positionsPageFeed.data;
export const positionsPageLoading = positionsPageFeed.loading;
export const positionsPageError = positionsPageFeed.error;
export const refreshPositionsPage = positionsPageFeed.refresh;

/** Positions Overview's own response. */
const overviewPositionsFeed = positionsFeed();
export const overviewPositions = overviewPositionsFeed.data;
export const overviewPositionsLoading = overviewPositionsFeed.loading;
export const overviewPositionsError = overviewPositionsFeed.error;
export const refreshOverviewPositions = overviewPositionsFeed.refresh;

/** Positions Stats' own response. */
const statsPositionsFeed = positionsFeed();
export const statsPositions = statsPositionsFeed.data;
export const statsPositionsLoading = statsPositionsFeed.loading;
export const statsPositionsError = statsPositionsFeed.error;
export const refreshStatsPositions = statsPositionsFeed.refresh;

/** Positions Simulate's own response. */
const simPositionsFeed = positionsFeed();
export const simPositions = simPositionsFeed.data;
export const simPositionsLoading = simPositionsFeed.loading;
export const simPositionsError = simPositionsFeed.error;
export const refreshSimPositions = simPositionsFeed.refresh;

/** Every downloaded year's positions, for Positions Simulate's daily limit
 *  and cold streak: the trades they look at can sit in another year than the
 *  one picked. Loaded only while one of them is on. A failure keeps what's there. */
export const simHistory = writable<PositionsResponse | null>(null);
export const simHistoryError = writable<string | null>(null);
export async function refreshSimHistory(): Promise<void> {
  try {
    simHistory.set(await api.positions("all", "exclude"));
    simHistoryError.set(null);
  } catch (e) {
    simHistoryError.set(e instanceof Error ? e.message : "Failed to load every year's positions");
  }
}

// ── Preferences ───────────────────────────────────────────────────────────────

export type TxFilter = "all" | "realized" | "opening";

/** Ledger filter. Defaults to showing every execution, opens included, the
 *  way IBKR's own apps do. Persisted so the choice survives a reload. */
export const txFilter = persisted<TxFilter>("ibkr.tx.filter", "all");

/** Symbols to show in the ledger. Empty means every symbol. Persisted like
 *  txFilter; a stale symbol from a since-changed period just filters to
 *  nothing rather than erroring, same as any other empty-result state. */
export const txSymbols = persisted<string[]>("ibkr.tx.symbols", []);

/** Months to show in the ledger, as "YYYY-MM" keys. Empty means every month,
 *  same convention as txSymbols. */
export const txMonths = persisted<string[]>("ibkr.tx.months", []);

/** Collapse an order's partial fills into one ledger row. Off by default --
 *  it changes numbers people are used to reading per-execution (price,
 *  time), so it should be an opt-in rather than a surprise on load. */
export const txGroupFills = persisted<boolean>("ibkr.tx.groupFills", false);

export type PosFilter = "all" | "open" | "closed";

/** Positions filter, same idea as txFilter. */
export const posFilter = persisted<PosFilter>("ibkr.pos.filter", "all");

/** Symbols to show on the Positions page, same idea as txSymbols. */
export const posSymbols = persisted<string[]>("ibkr.pos.symbols", []);

/** Show only carry-in positions -- orthogonal to posFilter, since a
 *  carry-in can be either open or closed. Off by default. */
export const posCarryInOnly = persisted<boolean>("ibkr.pos.carryInOnly", false);

/** Fold closed positions' realized P&L into the Open Positions page's
 *  totals, back to the earliest still-open position in the selected
 *  from-year -- see boundaryDate in positions/open/+page.svelte. Off by
 *  default, same reasoning as txGroupFills: it changes numbers people are
 *  used to reading, so it should be opt-in rather than a surprise on load. */
export const posIncludeRealized = persisted<boolean>("ibkr.pos.includeRealized", false);

/** Count partially-closed positions (still open, but with some exits
 *  already realized) in the Positions page's Streak flow, by the P&L
 *  they've realized so far. On by default -- "All" is expected to show
 *  every position that has an outcome yet. */
export const posStreakIncludePartial = persisted<boolean>("ibkr.pos.streakIncludePartial", true);

export interface StreakLossLines {
  on: boolean;
  /** Loss-run length that draws the yellow line. */
  caution: number;
  /** Loss-run length that draws the orange line. Always > caution. */
  alert: number;
}

/** Threshold lines on the Positions page's Streak flow: a yellow one at
 *  `caution` consecutive losses and an orange one at `alert`. On by
 *  default at 3 and 5. */
export const posStreakLossLines = persisted<StreakLossLines>("ibkr.pos.streakLossLines", {
  on: true,
  caution: 3,
  alert: 5,
});

export type PosSide = "all" | "long" | "short";


/** An ABV reading range, in %, both ends inclusive. */
export type BreadthRange = [number, number];
export const ANY_BREADTH: BreadthRange = [0, 100];


/** A stored or typed range made safe to use: numbers, clamped to 0-100,
 *  low end first. */
export function breadthRange(r: unknown): BreadthRange {
  const pick = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Math.min(100, Math.max(0, Number(v))) : d);
  const [a, b] = Array.isArray(r) ? r : [];
  const lo = pick(a, 0);
  const hi = pick(b, 100);
  return lo <= hi ? [lo, hi] : [hi, lo];
}
export function isAnyBreadth(r: BreadthRange): boolean {
  return r[0] <= 0 && r[1] >= 100;
}

/** Whether a reading passes one measure's filter. With `not`, strictly
 *  outside the range: an end value is inside it. No reading never passes a
 *  set range, either way round -- it is neither inside nor outside. */
export function breadthMatches(v: number | null, r: BreadthRange, not = false): boolean {
  if (isAnyBreadth(r)) return true;
  if (v === null) return false;
  const inside = v >= r[0] && v <= r[1];
  return not ? !inside : inside;
}

const fmtPct = (v: number) => String(Math.round(v * 10) / 10);

/** How a set filter reads, e.g. "ABV/50 30–50%", "ABV/50 under 50%" (Not
 *  50–100: one-sided, so just its other side), "ABV/50 outside 30–70%". */
export function describeBreadth(ma: 50 | 200, [lo, hi]: BreadthRange, not = false): string {
  const span = not
    ? lo <= 0
      ? `over ${fmtPct(hi)}%`
      : hi >= 100
        ? `under ${fmtPct(lo)}%`
        : `outside ${fmtPct(lo)}–${fmtPct(hi)}%`
    : lo <= 0
      ? `under ${fmtPct(hi)}%`
      : hi >= 100
        ? `over ${fmtPct(lo)}%`
        : `${fmtPct(lo)}–${fmtPct(hi)}%`;
  return `ABV/${ma} ${span}`;
}

/** A filter in a page link: "20-40", or "!50-100" for Not. */
export function breadthParam(r: BreadthRange, not = false): string {
  return `${not ? "!" : ""}${r[0]}-${r[1]}`;
}
export function parseBreadthParam(raw: string | null): { range: BreadthRange; not: boolean } | null {
  const m = raw?.match(/^(!?)(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const range = breadthRange([m[2], m[3]]);
  return { range, not: m[1] === "!" && !isAnyBreadth(range) };
}

/** One "price change before entry" rule: the stock's % change over `days`
 *  trading days up to the close before the buy, compared with `value`.
 *  "any" (or no value) is a rule that filters nothing. */
export type ChangeOp = "any" | "gt" | "gte" | "lte" | "lt";
export interface ChangeRule {
  days: number;
  op: ChangeOp;
  value: number | null;
}
export const CHANGE_MAX_DAYS = 252;
export const NEW_CHANGE_RULE: ChangeRule = { days: 5, op: "any", value: null };


const CHANGE_OPS: ChangeOp[] = ["any", "gt", "gte", "lte", "lt"];
const CHANGE_SYMBOL: Record<Exclude<ChangeOp, "any">, string> = { gt: ">", gte: "≥", lte: "≤", lt: "<" };

/** Stored or linked rules made safe to use. */
export function changeRules(raw: unknown): ChangeRule[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r): ChangeRule[] => {
    if (!r || typeof r !== "object") return [];
    const { days, op, value } = r as Record<string, unknown>;
    const d = Math.round(Number(days));
    if (!Number.isFinite(d)) return [];
    const v = value === null || value === "" || value === undefined ? null : Number(value);
    return [
      {
        days: Math.min(CHANGE_MAX_DAYS, Math.max(1, d)),
        op: CHANGE_OPS.includes(op as ChangeOp) ? (op as ChangeOp) : "any",
        value: v === null || !Number.isFinite(v) ? null : v,
      },
    ];
  });
}
export function isChangeRuleOn(r: ChangeRule): boolean {
  return r.op !== "any" && r.value !== null;
}
/** Whether a reading passes a rule. No reading never passes a set rule. */
export function changeMatches(v: number | null | undefined, r: ChangeRule): boolean {
  if (!isChangeRuleOn(r)) return true;
  if (v === null || v === undefined) return false;
  const t = r.value!;
  return r.op === "gt" ? v > t : r.op === "gte" ? v >= t : r.op === "lte" ? v <= t : v < t;
}
/** How a set rule reads: "63-day change ≥ 30%". */
export function describeChange(r: ChangeRule): string {
  return r.op === "any" ? `${r.days}-day change` : `${r.days}-day change ${CHANGE_SYMBOL[r.op]} ${r.value}%`;
}
/** The set rules in a page link: "63:gte:30,5:lt:5". */
export function changeParam(rules: ChangeRule[]): string {
  return rules
    .filter(isChangeRuleOn)
    .map((r) => `${r.days}:${r.op}:${r.value}`)
    .join(",");
}
export function parseChangeParam(raw: string | null): ChangeRule[] {
  if (!raw) return [];
  return changeRules(
    raw.split(",").map((part) => {
      const [days, op, value] = part.split(":");
      return { days, op, value };
    }),
  ).filter(isChangeRuleOn);
}

/** Realized P&L filter: winners (> $0), losers (< $0) or all, within an
 *  optional $ range (both ends inclusive; null is an open end). */
export type PnlOutcome = "all" | "win" | "loss";
export interface PnlFilter {
  outcome: PnlOutcome;
  min: number | null;
  max: number | null;
}
export const ANY_PNL: PnlFilter = { outcome: "all", min: null, max: null };

const PNL_OUTCOMES: PnlOutcome[] = ["all", "win", "loss"];
/** A stored or linked P&L filter made safe to use: low end first. */
export function pnlFilter(raw: unknown): PnlFilter {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const end = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  let min = end(r.min);
  let max = end(r.max);
  if (min !== null && max !== null && min > max) [min, max] = [max, min];
  return { outcome: PNL_OUTCOMES.includes(r.outcome as PnlOutcome) ? (r.outcome as PnlOutcome) : "all", min, max };
}
export function isAnyPnl(f: PnlFilter): boolean {
  return f.outcome === "all" && f.min === null && f.max === null;
}
/** Whether a realized P&L passes. Nothing realized never passes a set filter. */
export function pnlMatches(v: number | null | undefined, f: PnlFilter): boolean {
  if (isAnyPnl(f)) return true;
  if (v === null || v === undefined) return false;
  if (f.outcome === "win" && !(v > 0)) return false;
  if (f.outcome === "loss" && !(v < 0)) return false;
  return (f.min === null || v >= f.min) && (f.max === null || v <= f.max);
}
const fmtDollars = (v: number) => `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
/** How a set filter reads: "Losers ≤ -$250", "P&L -$50 to $50". */
export function describePnl(f: PnlFilter): string {
  const range =
    f.min !== null && f.max !== null
      ? `${fmtDollars(f.min)} to ${fmtDollars(f.max)}`
      : f.min !== null
        ? `≥ ${fmtDollars(f.min)}`
        : f.max !== null
          ? `≤ ${fmtDollars(f.max)}`
          : "";
  const what = f.outcome === "win" ? "Winners" : f.outcome === "loss" ? "Losers" : "P&L";
  return range ? `${what} ${range}` : what;
}
/** In a page link: "loss:..-250", "win:500..", "all:-50..50". */
export function pnlParam(f: PnlFilter): string {
  return `${f.outcome}:${f.min ?? ""}..${f.max ?? ""}`;
}
export function parsePnlParam(raw: string | null): PnlFilter | null {
  const m = raw?.match(/^(all|win|loss):(-?\d+(?:\.\d+)?)?\.\.(-?\d+(?:\.\d+)?)?$/);
  if (!m) return null;
  const f = pnlFilter({ outcome: m[1], min: m[2] ?? null, max: m[3] ?? null });
  return isAnyPnl(f) ? null : f;
}

/** The journal filter's "positions with no tags" pick. Never a tag id:
 *  those are always "t" and a number. */
export const UNTAGGED = "untagged";

/**
 * One page's Filters-popover state (see AdvancedFilters and
 * lib/positionFilters.ts):
 * - dateFrom/dateTo: "YYYY-MM-DD", null for an open end, against whichever
 *   date posGroupBy keys off. The only "which dates" filter -- a month is
 *   just a date range.
 * - side; assetCategories ("STK", "CFD"...; empty means every one).
 * - abv50/abv200: ABV at the close before entry, [0, 100] (Any) filters
 *   nothing; abv50Not/abv200Not keep the readings OUTSIDE the range
 *   instead, ignored while it's Any.
 * - changeRules: price change before entry, all of which must hold.
 * - pnl: realized P&L -- winners or losers, within a $ range.
 * - journalTags: journal tag ids, keeping positions with any of them; or
 *   just [UNTAGGED], keeping those with no tags.
 * - qqqPhases: QQQ's market phase on the entry day (lib/qqqAtEntry), as
 *   MARKET_PHASES zone keys or "none" (no phase), keeping positions entered
 *   in any of them; empty filters nothing. qqqPhaseView: the phase as it
 *   looked on the day ("then") or as drawn today ("drawn").
 * Read them through filterValues(), which makes the stored JSON safe.
 */
export interface PositionFilterStores {
  dateFrom: Writable<string | null>;
  dateTo: Writable<string | null>;
  side: Writable<PosSide>;
  assetCategories: Writable<string[]>;
  abv50: Writable<BreadthRange>;
  abv200: Writable<BreadthRange>;
  abv50Not: Writable<boolean>;
  abv200Not: Writable<boolean>;
  changeRules: Writable<ChangeRule[]>;
  pnl: Writable<PnlFilter>;
  journalTags: Writable<string[]>;
  qqqPhases: Writable<string[]>;
  qqqPhaseView: Writable<StatsPhaseView>;
}
function positionFilterStores(prefix: string): PositionFilterStores {
  return {
    dateFrom: persisted<string | null>(`${prefix}.dateFrom`, null),
    dateTo: persisted<string | null>(`${prefix}.dateTo`, null),
    side: persisted<PosSide>(`${prefix}.side`, "all"),
    assetCategories: persisted<string[]>(`${prefix}.assetCategories`, []),
    abv50: persisted<BreadthRange>(`${prefix}.abv50`, ANY_BREADTH),
    abv200: persisted<BreadthRange>(`${prefix}.abv200`, ANY_BREADTH),
    abv50Not: persisted<boolean>(`${prefix}.abv50Not`, false),
    abv200Not: persisted<boolean>(`${prefix}.abv200Not`, false),
    changeRules: persisted<ChangeRule[]>(`${prefix}.changeRules`, []),
    pnl: persisted<PnlFilter>(`${prefix}.pnl`, ANY_PNL),
    journalTags: persisted<string[]>(`${prefix}.journalTags`, []),
    qqqPhases: persisted<string[]>(`${prefix}.qqqPhases`, []),
    qqqPhaseView: persisted<StatsPhaseView>(`${prefix}.qqqPhaseView`, "then"),
  };
}
/** The Positions page's filters. */
export const posFilters = positionFilterStores("ibkr.pos");
/** Positions Overview's Monthly P&L card's -- kept apart from the Positions
 *  page's, so setting one never changes the other. */
export const overviewFilters = positionFilterStores("ibkr.posOverview");
/** The Positions Stats page's -- its own, like the Monthly P&L card's. */
export const statsFilters = positionFilterStores("ibkr.posStats");
/** The Positions Stats page's All / Open only / Closed only -- its own,
 *  apart from the Positions page's, and Closed only unless switched. An
 *  open position counts by what it has realized so far; one that has sold
 *  nothing yet has nothing to count. */
export const statsFilter = persisted<PosFilter>("ibkr.posStats.filter", "closed");
/** Positions Overview's All / Open only / Closed only -- its own, apart
 *  from the Positions page's, and Closed only unless switched. An open
 *  position counts by what it has realized so far; one that has sold
 *  nothing yet has nothing to count. */
export const overviewFilter = persisted<PosFilter>("ibkr.posOverview.filter", "closed");
/** Positions Overview's Carry-in only -- its own, apart from the Positions
 *  page's (though Group by is shared), and off unless switched
 *  (lib/positionFilters carryInModeFor). */
export const overviewCarryInOnly = persisted<boolean>("ibkr.posOverview.carryInOnly", false);
/** Positions Stats' Carry-in only -- its own, apart from the Positions
 *  page's, and off unless switched (lib/positionFilters carryInModeFor). */
export const statsCarryInOnly = persisted<boolean>("ibkr.posStats.carryInOnly", false);
/** The Positions Stats page's symbol pills (empty: every symbol). */
export const statsSymbols = persisted<string[]>("ibkr.posStats.symbols", []);
/** What the Positions Stats histogram measures each position in: R (its
 *  P&L ÷ the average loss, lib/positionReturn averageLoss) or % of what it
 *  cost to open. */
export type StatsUnit = "r" | "pct" | "adr";
export const statsUnit = persisted<StatsUnit>("ibkr.posStats.unit", "r");
/** Which QQQ market phase the Positions Stats phase card groups each
 *  position by: as it looked on its day -- bought or sold, by statsGroupBy
 *  -- worked out from the closes up to then, or as today's chart draws that
 *  day, with hindsight (lib/qqqAtEntry). */
export type StatsPhaseView = "then" | "drawn";
export const statsPhaseView = persisted<StatsPhaseView>("ibkr.posStats.phaseView", "then");
/** What the bars of Positions Stats' New positions per day compare: the
 *  day's 1st, 2nd, 3rd... new position, or days with 1, 2, 3... of them
 *  (lib/dayOrder). */
export type StatsDayView = "order" | "busy";
export const statsDayView = persisted<StatsDayView>("ibkr.posStats.dayView", "order");

export type PosGroupBy = "exit" | "entry";

// A new key, so a choice saved while Exit date was the default doesn't
// outlast the switch to Entry date: every browser starts on Entry date
// once, then keeps whatever is picked. The old key is cleared.
if (browser) {
  try {
    localStorage.removeItem("ibkr.pos.groupBy");
  } catch {
    // Private mode -- nothing was saved anyway.
  }
}
/** Which date the Positions table's day bands key off, shared with
 *  Positions Overview. "entry" (the default) groups by when a position was
 *  opened, so it shows how a day's opens eventually turned out even if some
 *  took days to close -- and leaves carry-ins out, having no entry day,
 *  unless Carry-in only is on; "exit" matches money actually realized that
 *  day. */
export const posGroupBy = persisted<PosGroupBy>("ibkr.pos.groupBy2", "entry");
/** The Positions Stats page's own Group by -- kept apart from the Positions
 *  page's, and by entry date unless switched: the day each position's QQQ
 *  phase is read on and its month on the phase chart, the date the Filters
 *  popover's range keys off, and the table's day bands. */
export const statsGroupBy = persisted<PosGroupBy>("ibkr.posStats.groupBy", "entry");

// ── Positions Simulate ────────────────────────────────────────────────────────

/** Positions Simulate's rules, as stored: lib/simulate readRules makes
 *  them safe. */
export const simRules = persisted<unknown>("ibkr.posSim.rules", null);
/** Its cold streak rule, as stored: lib/simCold readCold makes it safe. */
export const simCold = persisted<unknown>("ibkr.posSim.cold", null);
/** Its daily limit, as stored: lib/simDaily readDaily makes it safe. */
export const simDaily = persisted<unknown>("ibkr.posSim.daily", null);
/** Which of its rule cards are collapsed, as stored: lib/simRules readFolds
 *  makes it safe. Not in the link. */
export const simFolds = persisted<unknown>("ibkr.posSim.folds", null);
/** Whether a resized position's commission scales with its size (true) or
 *  stays what it paid (lib/simulate). */
export const simCommissionsScale = persisted<boolean>("ibkr.posSim.commissionsScale", true);
/** Positions Simulate's own Group by and Carry-in only, apart from Stats'
 *  (lib/positionFilters carryInModeFor). */
export const simGroupBy = persisted<PosGroupBy>("ibkr.posSim.groupBy", "entry");
export const simCarryInOnly = persisted<boolean>("ibkr.posSim.carryInOnly", false);
/** Positions Simulate's All / Open only / Closed only -- its own, Closed
 *  only unless switched. An open position counts, and is resized, by what
 *  it has realized so far. */
export const simFilter = persisted<PosFilter>("ibkr.posSim.filter", "closed");
/** Which 1R the simulated R histogram measures in: the actual positions'
 *  average loss, so both sides share one yardstick, or its own. */
export type SimRUnit = "actual" | "own";
export const simRUnit = persisted<SimRUnit>("ibkr.posSim.rUnit", "actual");
/** The phase section's view, as statsPhaseView but As drawn today unless
 *  switched. (A new key: the first one saved On the day as soon as the page
 *  read it.) */
export const simPhaseView = persisted<StatsPhaseView>("ibkr.posSim.phaseDrawn", "drawn");

/** The position side panel's width in px, or "full" for the whole window --
 *  set by dragging its left edge or its Narrow / Wide / Full buttons, and
 *  kept for the next position and the next visit. */
export const posPanelWidth = persisted<number | "full">("ibkr.pos.panelWidth", 1240);

export type EntryLabels = "line" | "axis";

/** Where the side panel's daily chart writes each buy's price: on the end
 *  of its short entry line ("line", the default) or as a tag on the price
 *  axis ("axis"). */
export const posEntryLabels = persisted<EntryLabels>("ibkr.pos.entryLabels", "line");

/** How many trading days each buy's entry line runs either side of the
 *  buy, 1-20 -- the toolbar's ±2d / ±5d / ±10d presets or the menu's
 *  slider. Read through entryHalfBars() so a bad stored value can't leak. */
export const posEntryLength = persisted<number>("ibkr.pos.entryLength", 5);
export const ENTRY_LENGTH_MIN = 1;
export const ENTRY_LENGTH_MAX = 20;
export function entryHalfBars(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(ENTRY_LENGTH_MAX, Math.max(ENTRY_LENGTH_MIN, n)) : 5;
}

/** The side panel's chart timeframe: daily candles (the default) or weekly,
 *  from the D / W switch in the chart's toolbar. QQQ and the ABV strips
 *  follow it, and it's remembered for every position. */
export const posChartTimeframe = persisted<Timeframe>("ibkr.pos.chartTimeframe", "D");

/** What the index charts paint behind their candles (lib/chartBackgrounds),
 *  from the Background menu in their toolbar: the Index MA Trend by default,
 *  or none. One choice for every chart that offers it. */
export const chartBackgroundChoice = persisted<ChartBackgroundChoice>("ibkr.chart.background", "indexMaTrend");

export type BreadthMode = "columns" | "days";

/** Where the Positions table shows ABV/50 and ABV/200: on every position's
 *  row ("columns", the default), or once on each day's row, in the same
 *  two columns ("days"). */
export const posBreadthMode = persisted<BreadthMode>("ibkr.pos.breadthMode", "columns");

export type MonthlyPnlView = "charts" | "table";

/** Layout the Monthly panel (MonthlyPnL.svelte) renders in -- stacked bar
 *  charts (default) or a dense scorecard table, which holds up better once
 *  a period has 20+ months. Shared by every page that embeds the panel, so
 *  the choice follows you between Overview and Positions Overview. */
export const monthlyPnlView = persisted<MonthlyPnlView>("ibkr.monthlyPnl.view", "charts");

/** Selected period: "all" or a four-digit year. Shared by Overview,
 *  Transactions and Positions so the choice follows you between them.
 *  Defaults to "all" so a freshly downloaded year shows up without anyone
 *  hunting for a setting. */
export const period = persisted<string>("ibkr.period", "all");

/** Re-fetch every period-scoped feed when the period changes. */
export function setPeriod(value: string): void {
  if (get(period) === value) return;
  period.set(value);
  pnlLoading.set(true);
  transactionsLoading.set(true);
  positionsLoading.set(true);
  void refreshPnL();
  void refreshTransactions();
  void refreshPositions();
}

// ── History / downloads ───────────────────────────────────────────────────────

const HISTORY_POLL_MS = 4000;

export const history = writable<HistoryStatus | null>(null);
export const historyError = writable<string | null>(null);

let historyPoll: ReturnType<typeof setInterval> | null = null;
let wasDownloading: number | null = null;

export async function refreshHistory(): Promise<void> {
  try {
    const status = await api.history();
    history.set(status);

    // A download just finished: what "all" covers has changed, so the other
    // two pages are now showing a stale view of the data.
    if (wasDownloading !== null && status.downloading === null) {
      void refreshPnL();
      void refreshTransactions();
    }
    wasDownloading = status.downloading;

    // Poll only while a download is actually running. A permanent 4s timer
    // against an idle server is the kind of thing that quietly runs forever.
    if (status.downloading !== null) startHistoryPoll();
    else stopHistoryPoll();
  } catch (e) {
    historyError.set(e instanceof Error ? e.message : "Failed to load history");
    stopHistoryPoll();
  }
}

function startHistoryPoll(): void {
  if (historyPoll !== null) return;
  historyPoll = setInterval(refreshHistory, HISTORY_POLL_MS);
}

export function stopHistoryPoll(): void {
  if (historyPoll === null) return;
  clearInterval(historyPoll);
  historyPoll = null;
}

/** Start a download. Returns the server's message so the page can show why
 *  nothing happened when it refuses. */
export async function downloadYear(year: number): Promise<{ started: boolean; message: string }> {
  historyError.set(null);
  try {
    const res = await api.downloadYear(year);
    await refreshHistory();
    if (res.started) {
      // A finished download changes what "all" covers.
      startHistoryPoll();
    }
    return res;
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not start the download";
    historyError.set(message);
    return { started: false, message };
  }
}
