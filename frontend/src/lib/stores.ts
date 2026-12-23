/**
 * Data stores. Follows ui-reference/src/lib/stores.ts: a writable per feed,
 * plus a refresh function that flags loading, catches into an error store,
 * and always clears loading in a finally.
 */

import { get, writable, type Writable } from "svelte/store";
import { browser } from "$app/environment";
import {
  api,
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

export async function refreshPositions(): Promise<void> {
  positionsError.set(null);
  try {
    positions.set(await api.positions(get(period)));
  } catch (e) {
    positionsError.set(e instanceof Error ? e.message : "Failed to load positions");
  } finally {
    positionsLoading.set(false);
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

/** Direction filter for the Positions page, same multi-value convention as
 *  posFilter. */
export const posSide = persisted<PosSide>("ibkr.pos.side", "all");

/** Date-range filter for the Positions page, as "YYYY-MM-DD" strings (or
 *  null for an open end) -- applied against whichever date posGroupBy
 *  currently keys off. The only "which dates" filter this page has --
 *  there's no separate month filter, since a month is just a date range
 *  a user would otherwise have to type by hand. */
export const posDateFrom = persisted<string | null>("ibkr.pos.dateFrom", null);
export const posDateTo = persisted<string | null>("ibkr.pos.dateTo", null);

/** Asset-category filter (e.g. "STK", "CFD"), same multi-select convention
 *  as posSymbols -- empty means every category. */
export const posAssetCategories = persisted<string[]>("ibkr.pos.assetCategories", []);

/** An ABV reading range, in %, both ends inclusive. */
export type BreadthRange = [number, number];
export const ANY_BREADTH: BreadthRange = [0, 100];

/** Breadth-at-entry filters for the Positions page: keep positions whose
 *  ABV/50 (or ABV/200) at the close before entry falls in the range.
 *  [0, 100] -- the default -- filters nothing. */
export const posAbv50 = persisted<BreadthRange>("ibkr.pos.abv50", ANY_BREADTH);
export const posAbv200 = persisted<BreadthRange>("ibkr.pos.abv200", ANY_BREADTH);

/** The same filters for Positions Overview's Monthly P&L card -- kept apart
 *  from the Positions page's, so setting one never changes the other. */
export const overviewAbv50 = persisted<BreadthRange>("ibkr.posOverview.abv50", ANY_BREADTH);
export const overviewAbv200 = persisted<BreadthRange>("ibkr.posOverview.abv200", ANY_BREADTH);

/** "Not": keep the readings OUTSIDE that measure's range instead. Ignored
 *  while the range is Any (nothing lies outside 0-100). */
export const posAbv50Not = persisted<boolean>("ibkr.pos.abv50Not", false);
export const posAbv200Not = persisted<boolean>("ibkr.pos.abv200Not", false);
export const overviewAbv50Not = persisted<boolean>("ibkr.posOverview.abv50Not", false);
export const overviewAbv200Not = persisted<boolean>("ibkr.posOverview.abv200Not", false);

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

export type PosGroupBy = "exit" | "entry";

/** Which date the Positions table's day bands key off. "exit" matches money
 *  actually realized that day (same as Overview); "entry" groups by when a
 *  position was opened, so it shows how a day's opens eventually turned out
 *  even if some took days to close. */
export const posGroupBy = persisted<PosGroupBy>("ibkr.pos.groupBy", "exit");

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
