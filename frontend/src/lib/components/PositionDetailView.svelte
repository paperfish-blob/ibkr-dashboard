<script lang="ts" module>
  /** Below this width (the side panel's, or the window's on the detail
   *  page) the view drops to one column. */
  export const TWO_COLUMN_WIDTH = 1100;
</script>

<script lang="ts">
  /**
   * One position: a header (symbol, badges, dates, P&L), then an at-a-glance
   * card, a transactions table and the journal on the left, the daily chart and QQQ with
   * its breadth strips stacked on the right, zoomed to the trade with the
   * held days shaded. The single body of both the Positions page's side
   * panel and the /positions/detail page, so both always show the same
   * thing. `columns={1}` (a narrow panel or window) stacks it, charts first
   * and a little shorter so they stay in view.
   */
  import { untrack } from "svelte";
  import SkeletonCard from "./SkeletonCard.svelte";
  import JournalCard from "./JournalCard.svelte";
  import {
    ENTRY_LENGTH_MAX,
    ENTRY_LENGTH_MIN,
    entryHalfBars,
    posEntryLabels,
    posEntryLength,
    posChartTimeframe,
    type EntryLabels,
    chartBackgroundChoice,
  } from "$lib/stores";
  import { barTimeOf, toWeeklyBars, type Timeframe } from "$lib/timeframe";
  import { BREADTH_MAS, breadthLookups } from "$lib/breadth";
  import BreadthReading from "./BreadthReading.svelte";
  import SymbolChart, { type VisibleRangeReport } from "./SymbolChart.svelte";
  import ChartBackgroundMenu from "./ChartBackgroundMenu.svelte";
  import {
    fmtMoney,
    fmtPriceLike,
    fmtQty,
    grossAmount,
    num,
    sideClass,
    sideLabel,
    toneOf,
    EM_DASH,
    fmtDay,
    fmtFullDate,
  } from "$lib/format";
  import { exitSummary, fmtPct, holdText, legColor, legTag, priceMovePct, sessionTag } from "$lib/positionStats";
  import {
    api,
    positionDetailParams,
    splitAdjustedPrice,
    type CompanyInfoResult,
    type MarketDataResult,
    type OHLCVBar,
    type Position,
    type PositionLeg,
    type StockSplit,
  } from "$lib/api";

  interface Props {
    position: Position;
    /** Two columns, or one stacked (charts first) -- the caller picks it
     *  from its own width against TWO_COLUMN_WIDTH. */
    columns?: 1 | 2;
  }
  let { position, columns = 2 }: Props = $props();
  const oneCol = $derived(columns === 1);

  // Sector/industry for the header's subtitle.
  let companyInfo = $state<CompanyInfoResult | null>(null);

  // Two columns: the charts column is sticky beside the transactions, so it
  // has to fit the scroller's height (the side panel's body, or the window
  // on the detail page) or its bottom (the ABV/200 strip) sits below the
  // fold. Its charts shrink together, down to FIT_MIN_SCALE, until the whole
  // column fits; past that, the column scrolls up until its bottom shows and
  // sticks there instead (stickyTop).
  const FULL = { daily: 340, qqq: 200, strip: 90 };
  const FIT_MIN_SCALE = 0.6;
  const FIT_BOTTOM_GAP = 20;
  /** Room above the charts once they stick to the window's top edge -- the
   *  side panel's own body already has padding there. */
  const WINDOW_STICKY_GAP = 16;
  let splitEl: HTMLDivElement | undefined = $state();
  let chartsEl: HTMLDivElement | undefined = $state();
  let fitScale = $state(1);
  let stickyTop = $state(0);
  const fit = $derived(oneCol ? 1 : fitScale);
  const dailyH = $derived(oneCol ? 260 : Math.round(FULL.daily * fit));
  const qqqH = $derived(oneCol ? 150 : Math.round(FULL.qqq * fit));
  const stripH = $derived(oneCol ? 76 : Math.round(FULL.strip * fit));

  function scrollParent(el: HTMLElement): HTMLElement | null {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if (oy === "auto" || oy === "scroll") return p;
    }
    return null;
  }

  $effect(() => {
    if (oneCol || !splitEl || !chartsEl) {
      stickyTop = 0;
      return;
    }
    const split = splitEl;
    const charts = chartsEl;
    // No scrolling ancestor: the page itself scrolls, in the window.
    const scroller = scrollParent(split);
    const view = scroller
      ? () => ({ top: scroller.getBoundingClientRect().top, scrolled: scroller.scrollTop, height: scroller.clientHeight })
      : () => ({ top: 0, scrolled: window.scrollY, height: window.innerHeight });
    const gap = scroller ? 0 : WINDOW_STICKY_GAP;
    const measure = () => {
      // Everything in the column but the resizable chart bodies -- toolbars,
      // gaps, axes -- is fixed, so it's measured, not guessed.
      const strips = charts.querySelectorAll(".pane").length;
      const flexNow = dailyH + (showIndex ? qqqH : 0) + strips * stripH;
      const flexFull = FULL.daily + (showIndex ? FULL.qqq : 0) + strips * FULL.strip;
      const overhead = charts.offsetHeight - flexNow;
      const v = view();
      const splitTop = split.getBoundingClientRect().top - v.top + v.scrolled;
      const avail = v.height - splitTop - FIT_BOTTOM_GAP;
      const next = Math.min(1, Math.max(FIT_MIN_SCALE, (avail - overhead) / flexFull));
      if (Math.abs(next - fitScale) > 0.005) fitScale = next;
      stickyTop = Math.min(gap, v.height - charts.offsetHeight - FIT_BOTTOM_GAP);
    };
    // Untracked: the heights this sets change the column's size, which the
    // observer below picks up -- the effect itself only reruns for a new
    // layout or element.
    untrack(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(scroller ?? document.documentElement);
    ro.observe(charts);
    if (!scroller) window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  });

  /** Which position this is -- the object itself is replaced on every
   *  positions poll, so identity can't be used to tell "a different
   *  position" from "the same one, refreshed". */
  const posKey = $derived(positionDetailParams(position).toString());
  /** Read by the fetch effects below instead of position.symbol, so a poll
   *  that hands back a fresh-but-identical position doesn't refetch the
   *  charts (and flash their loading state) every 30 seconds. */
  const symbol = $derived(position.symbol);

  interface TxRow {
    kind: "entry" | "exit";
    leg: PositionLeg;
    n: number;
  }

  // Entry and exit legs interleaved into one newest-first list, matching the
  // rest of the app -- "Entry"/"Exit" numbering still counts each type in
  // the order it actually happened, same as the table's own exit numbering.
  const txRows = $derived.by((): TxRow[] => {
    const entries: TxRow[] = position.entry_legs.map((leg, i) => ({ kind: "entry", leg, n: i + 1 }));
    const exits: TxRow[] = position.exit_legs.map((leg, i) => ({ kind: "exit", leg, n: i + 1 }));
    return [...entries, ...exits].sort((a, b) =>
      `${b.leg.trade_date}T${b.leg.trade_time}`.localeCompare(`${a.leg.trade_date}T${a.leg.trade_time}`),
    );
  });

  // Clicking a transaction row pins a price line on the chart at that leg's
  // fill price -- click again (or switch position) to clear it.
  let selectedTx = $state<{ kind: "entry" | "exit"; n: number } | null>(null);
  // Hovering an order anywhere (a sell-bar block, a
  // price-strip mark, a table row) previews it -- its table row lights up
  // and the chart draws its price line -- until the pointer leaves. A click
  // still pins it as the selection.
  let hoveredTx = $state<{ kind: "entry" | "exit"; n: number } | null>(null);
  $effect(() => {
    void posKey;
    selectedTx = null;
    hoveredTx = null;
  });
  function hoverTx(kind: "entry" | "exit", n: number) {
    hoveredTx = { kind, n };
  }
  function unhoverTx(kind: "entry" | "exit", n: number) {
    if (hoveredTx?.kind === kind && hoveredTx?.n === n) hoveredTx = null;
  }
  /** What the chart's price line shows: a hovered order's preview, else the
   *  selected one. */
  const chartTx = $derived(hoveredTx ?? selectedTx);
  function toggleSelectedTx(kind: "entry" | "exit", n: number) {
    selectedTx = selectedTx?.kind === kind && selectedTx?.n === n ? null : { kind, n };
  }
  function txRowId(kind: "entry" | "exit", n: number) {
    return `tx-row-${kind}-${n}`;
  }
  // Capture phase, so this runs before any bubble-phase window listener --
  // the side panel uses Up/Down to step between positions, and checks
  // defaultPrevented to leave the keys alone while a transaction row here
  // has them.
  function handleTxKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    // The side panel's resize handle uses Left/Right for its width.
    if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable], .resize-handle")) return;
    // The side panel keeps Up/Down for stepping between positions, so
    // orders step with Left/Right -- through the table's own on-screen
    // order, starting from the first row when none is selected.
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    stepTx(e.key === "ArrowRight" ? 1 : -1);
  }
  // A click anywhere outside a transaction row clears the selection -- the
  // row's own click (handled by toggleSelectedTx) already ran by the time
  // this bubbles up to window, so this only fires for clicks that started
  // outside every row.
  function handleOutsideClick(e: MouseEvent) {
    if (selectedTx && !(e.target as HTMLElement).closest(".tx-row, .tx-pick")) {
      selectedTx = null;
    }
  }
  $effect(() => {
    window.addEventListener("keydown", handleTxKeydown, { capture: true });
    window.addEventListener("click", handleOutsideClick);
    return () => {
      window.removeEventListener("keydown", handleTxKeydown, { capture: true });
      window.removeEventListener("click", handleOutsideClick);
    };
  });

  const selectedMarker = $derived.by(() => {
    const tx = chartTx;
    if (!tx) return null;
    const row = txRows.find((r) => r.kind === tx.kind && r.n === tx.n);
    if (!row || row.leg.price === null) return null;
    const rawPrice = num(row.leg.price);
    const adjPrice = splitAdjustedPrice(rawPrice, row.leg.trade_date, splits);
    // A pre-split fill's nominal price would otherwise sit off the top of
    // the chart's own split-adjusted scale -- the line is drawn (and
    // labeled) at the adjusted value instead, with a note when that's not
    // just the raw fill price, since the transaction list still
    // (correctly) shows the real, unadjusted number.
    const adjusted = Math.abs(adjPrice - rawPrice) > 0.0001;
    return {
      price: adjPrice,
      label: `${legTag(tx.kind, tx.n, num(row.leg.realized_pnl))} · ${fmtPriceLike(adjPrice, position.currency, 4)}${adjusted ? " (split-adj.)" : ""}`,
      color: sideClass(row.leg.buy_sell) === "sell" ? "#ef4444" : "#5b6cff",
    };
  });

  // Zooms the daily chart to the clicked row's own date -- otherwise an old
  // fill on a trade with a wide default view (see focusRange below) is a
  // sliver at the chart's edge, easy to miss under the flat price line
  // selectedMarker draws across the whole visible window.
  const selectedTradeDate = $derived.by(() => {
    if (!selectedTx) return null;
    const row = txRows.find((r) => r.kind === selectedTx!.kind && r.n === selectedTx!.n);
    return row?.leg.trade_date ?? null;
  });

  // MA200 needs 200 *trading* days of prior closes before its first point --
  // at this app's own trading-day/calendar-day ratio (252 sessions ≈ 365
  // days, see pctChangeAt below), that's ~290 days, rounded up generously to
  // 400 so the average isn't cutting it close in a holiday-heavy stretch.
  const MA200_WARMUP_DAYS = 400;
  const MAX_LOOKBACK_DAYS = 3650; // matches the backend's Query(..., le=3650)
  // The weekly chart's MA200 counts weeks: 200 weeks (1,400 days) of
  // closes before its first point, on top of the half year the weekly view
  // opens before the trade (and as much again when a recent trade's window
  // is pushed back from today), rounded up.
  const WEEKLY_MA200_WARMUP_DAYS = 1900;

  // ── Daily or weekly ──────────────────────────────────────────────────
  const weekly = $derived($posChartTimeframe === "W");
  const TIMEFRAMES: { value: Timeframe; label: string; title: string }[] = [
    { value: "D", label: "D", title: "Daily candles" },
    { value: "W", label: "W", title: "Weekly candles, each dated by its week's last trading day" },
  ];
  /** The entry line's unit in the toolbar: bars are days or weeks. */
  const barUnit = $derived(weekly ? "w" : "d");

  // How far back to fetch: enough trailing history from today to reach past
  // this position's own open date plus the MA200 warm-up, not just a fixed
  // recent window -- a trade from months or years ago still needs its own
  // entry to be inside the fetched range. Falls back to the default window
  // for a carry-in position, whose true open date is unknown.
  const lookbackDays = $derived.by(() => {
    if (!position.open_date) return 270;
    const daysSinceOpen = Math.ceil((Date.now() - new Date(position.open_date).getTime()) / 86_400_000);
    return Math.min(MAX_LOOKBACK_DAYS, daysSinceOpen + (weekly ? WEEKLY_MA200_WARMUP_DAYS : MA200_WARMUP_DAYS));
  });

  /** A chart marker, colored the same as the transaction table's sides. */
  type TradeMarker = {
    time: string;
    label: string;
    color: string;
    shape: "arrowUp" | "arrowDown";
    position: "aboveBar" | "belowBar";
  };

  // Default view: the trade's own entry-to-exit span (or to today, while
  // still open), padded a few weeks on each side for context -- not
  // whatever's most recent, which for an old, closed trade would show
  // nothing but flat, unrelated price action. A trade held only a couple of
  // weeks would otherwise pad out to a barely-wider window, stretching a
  // handful of candles across the whole panel with no room for the MAs to
  // show a trend -- so the window is widened, centered on the trade's own
  // midpoint, to a floor of MIN_FOCUS_DAYS when the padded span comes in
  // under that -- about six weeks, so a trade held a day or two still
  // opens on the trade itself; pan or zoom out for more history.
  const FOCUS_PADDING_DAYS = 20;
  const MIN_FOCUS_DAYS = 42;
  // Weekly opens wider, so the trade sits inside the bigger trend: about
  // half a year either side, and at least a year.
  const WEEKLY_FOCUS_PADDING_DAYS = 182;
  const WEEKLY_MIN_FOCUS_DAYS = 364;
  /** A selected row only zooms the chart when the default view spans more
   *  than this -- otherwise the row's date is already in view. */
  const ZOOM_ON_SELECT_DAYS = 120;
  const DAY_MS = 86_400_000;
  const focusRangeKey = $derived.by(() => {
    const dates = [...position.entry_legs, ...position.exit_legs].map((l) => l.trade_date);
    if (!dates.length) return undefined;
    const openMs = new Date(dates.reduce((a, b) => (a < b ? a : b))).getTime();
    const closeMs = position.is_open
      ? Date.now()
      : new Date(dates.reduce((a, b) => (a > b ? a : b))).getTime();

    const padDays = weekly ? WEEKLY_FOCUS_PADDING_DAYS : FOCUS_PADDING_DAYS;
    let fromMs = openMs - padDays * DAY_MS;
    let toMs = closeMs + padDays * DAY_MS;

    const minSpanMs = (weekly ? WEEKLY_MIN_FOCUS_DAYS : MIN_FOCUS_DAYS) * DAY_MS;
    if (toMs - fromMs < minSpanMs) {
      const midMs = (openMs + closeMs) / 2;
      fromMs = midMs - minSpanMs / 2;
      toMs = midMs + minSpanMs / 2;
    }

    // A trade closed only a few days ago would otherwise widen out into the
    // future, past today, where there's no price data -- push the overrun
    // onto `from` instead, trading blank space for real trailing history.
    const todayMs = Date.now();
    if (toMs > todayMs) {
      fromMs -= toMs - todayMs;
      toMs = todayMs;
    }

    return `${new Date(fromMs).toISOString().slice(0, 10)}|${new Date(toMs).toISOString().slice(0, 10)}`;
  });
  // Same string-key trick as tradeMarkers below: the chart re-applies its default
  // view whenever this object changes, so it must only change when the
  // window does -- not on every positions poll.
  const focusRange = $derived.by(() => {
    if (!focusRangeKey) return undefined;
    const [from, to] = focusRangeKey.split("|");
    return { from, to };
  });

  // The chart is a separate, optional data source (see market_data.py) --
  // fetched once per symbol, independent of the position/transaction data's
  // own refresh cycle. Each fetch below is stamped, so when the side panel
  // steps quickly between positions a slow answer for the previous symbol
  // can't land on top of the current one.
  let marketData = $state<MarketDataResult | null>(null);
  let marketDataLoading = $state(false);
  let marketFetchId = 0;
  $effect(() => {
    const sym = symbol;
    const lookback = lookbackDays;
    const id = ++marketFetchId;
    marketDataLoading = true;
    api
      .marketDataOhlcv(sym, lookback)
      .then((r) => {
        if (id === marketFetchId) marketData = r;
      })
      .catch((e) => {
        if (id !== marketFetchId) return;
        marketData = {
          ok: false,
          symbol: sym,
          bars: [],
          error: e instanceof Error ? e.message : "Failed to load chart",
        };
      })
      .finally(() => {
        if (id === marketFetchId) marketDataLoading = false;
      });
  });

  // Sector/industry for the caller's header -- Finviz classification
  // doesn't change with the positions refresh cycle, so it's fetched once
  // per symbol.
  let companyFetchId = 0;
  $effect(() => {
    const sym = symbol;
    const id = ++companyFetchId;
    companyInfo = null;
    api
      .companyInfo(sym)
      .then((r) => {
        if (id === companyFetchId) companyInfo = r;
      })
      .catch(() => {
        if (id === companyFetchId) companyInfo = null;
      });
  });

  // A symbol's split history, so an old fill's price line can be put on the
  // same split-adjusted scale as the chart's own bars (see selectedMarker
  // above) -- fetched once per symbol, same reasoning as companyInfo.
  let splits = $state<StockSplit[]>([]);
  let splitsFetchId = 0;
  $effect(() => {
    const sym = symbol;
    const id = ++splitsFetchId;
    splits = [];
    api
      .splits(sym)
      .then((r) => {
        if (id === splitsFetchId) splits = r.ok ? r.splits : [];
      })
      .catch(() => {
        if (id === splitsFetchId) splits = [];
      });
  });

  // Index context chart, shown above the position's own -- same lookback so
  // it covers the same history.
  let qqqBars = $state<OHLCVBar[]>([]);
  let qqqFetchId = 0;
  $effect(() => {
    const lookback = lookbackDays;
    const id = ++qqqFetchId;
    api
      .marketDataOhlcv("QQQ", lookback)
      .then((r) => {
        if (id === qqqFetchId && r.ok) qqqBars = r.bars;
      })
      .catch(() => {});
  });

  // Crosshair and pan state shared between the index chart and the daily
  // chart below it -- whichever one the user is actually interacting with
  // writes here, and both read it back (see SymbolChart's own
  // onCrosshairMove/syncCrosshairTime and onVisibleRangeChange/
  // syncVisibleRange docs for how the echo back to the originating chart
  // is suppressed).
  //
  // Each report is stamped with the next value of a single shared counter,
  // returned synchronously so the reporting chart can remember it as its
  // own high-water mark -- a fast drag fires many of these before the
  // round trip through the sibling chart completes, and without an
  // ordering stamp a late echo of an already-superseded move looks
  // "new" to the chart that originated it and gets reapplied, snapping
  // that chart backward mid-drag. Comparing sequence numbers instead of
  // the last-reported value lets a stale echo be recognized as stale
  // regardless of how the round trip is timed.
  let crosshairSeq = 0;
  let syncedCrosshair = $state<{ time: string | null; seq: number }>({ time: null, seq: 0 });
  function reportCrosshair(t: string | null): number {
    crosshairSeq += 1;
    syncedCrosshair = { time: t, seq: crosshairSeq };
    return crosshairSeq;
  }

  let rangeSeq = 0;
  let syncedRange = $state<(VisibleRangeReport & { seq: number }) | null>(null);
  function reportRange(r: VisibleRangeReport | null): number {
    if (!r) return rangeSeq;
    rangeSeq += 1;
    syncedRange = { ...r, seq: rangeSeq };
    return rangeSeq;
  }

  // QQQ's own change across the same focusRange the daily chart opens on --
  // not a fixed 1Y/YTD tile, so it reads as "how did the index do while
  // this trade was open" rather than an unrelated headline figure.
  function windowChange(bars: OHLCVBar[]): number | null {
    if (!focusRange || bars.length < 2) return null;
    const inWindow = bars.filter((b) => b.time >= focusRange.from && b.time <= focusRange.to);
    if (inWindow.length < 2) return null;
    const first = inWindow[0].close;
    const last = inWindow[inWindow.length - 1].close;
    if (first === 0) return null;
    return ((last - first) / first) * 100;
  }
  const qqqWindowChange = $derived(windowChange(qqqBars));
  const symbolWindowChange = $derived(windowChange(marketData?.ok ? marketData.bars : []));

  // What the two charts draw: the daily bars as fetched, or rolled up into
  // weeks. Everything else here (the price strip, "while held", the
  // headline moves) keeps reading the daily bars.
  const symbolChartBars = $derived(marketData?.ok ? (weekly ? toWeeklyBars(marketData.bars) : marketData.bars) : []);
  const qqqChartBars = $derived(weekly ? toWeeklyBars(qqqBars) : qqqBars);
  /** A trade date on the chart: its own day, or its week's bar. */
  const chartTime = (day: string) => (weekly ? barTimeOf(day, symbolChartBars) : day);

  /** The QQQ chart only shows alongside a symbol chart that loaded. */
  const showIndex = $derived(!!marketData?.ok && qqqBars.length > 0);

  const isShort = $derived(position.direction === "short");
  const entryPx = $derived(position.entry_price !== null ? num(position.entry_price) : null);
  const summary = $derived(exitSummary(position));
  /** Shares the position was built to -- unknown for a carry-in, whose
   *  entries happened before the fetched range. */
  const peakQty = $derived(
    position.is_carry_in ? null : position.entry_legs.reduce((a, l) => a + Math.abs(num(l.quantity)), 0) || null,
  );

  interface PanelRow extends TxRow {
    tag: string;
    qty: number;
    price: number | null;
    pnl: number;
    /** Shares still held once this order filled; null for a carry-in. */
    held: number | null;
    session: string | null;
    vsEntry: number | null;
  }
  /** Every order, oldest first, with the running shares held. */
  const chronoRows = $derived.by((): PanelRow[] => {
    let held = 0;
    return [...txRows].reverse().map((r) => {
      const qty = Math.abs(num(r.leg.quantity));
      held += r.kind === "entry" ? qty : -qty;
      const price = r.leg.price !== null ? num(r.leg.price) : null;
      const pnl = num(r.leg.realized_pnl);
      return {
        ...r,
        tag: legTag(r.kind, r.n, pnl),
        qty,
        price,
        pnl,
        held: peakQty === null ? null : Math.max(0, held),
        session: sessionTag(r.leg.trade_time),
        vsEntry: r.kind === "exit" ? priceMovePct(entryPx, price, position.direction) : null,
      };
    });
  });

  let oldestFirst = $state(true);
  const displayRows = $derived(oldestFirst ? chronoRows : [...chronoRows].reverse());
  /** The table's rows split into trading days, each with its own P&L and
   *  an "Opened"/"Added" tag for a day with entries -- the tag shows
   *  alongside the P&L on a day that both opened and sold. */
  const dayGroups = $derived.by(() => {
    const groups: { date: string; rows: PanelRow[]; pnl: number; hasExit: boolean; tag: string | null }[] = [];
    for (const r of displayRows) {
      let g = groups[groups.length - 1];
      if (!g || g.date !== r.leg.trade_date) {
        g = { date: r.leg.trade_date, rows: [], pnl: 0, hasExit: false, tag: null };
        groups.push(g);
      }
      g.rows.push(r);
      if (r.kind === "exit") {
        g.pnl += r.pnl;
        g.hasExit = true;
      } else if (r.n === 1) {
        g.tag = "Opened";
      } else if (!g.tag) {
        g.tag = "Added";
      }
    }
    return groups;
  });
  function dayTitle(iso: string): string {
    return new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  }

  function isSelected(r: TxRow) {
    return selectedTx?.kind === r.kind && selectedTx?.n === r.n;
  }
  function isHovered(r: TxRow) {
    return hoveredTx?.kind === r.kind && hoveredTx?.n === r.n;
  }

  // The sell bar's tooltip, anchored over the hovered (or focused) block --
  // measured from the block itself, since flex sizes it with the gaps
  // taken out, and kept inside the card at either end.
  const TIP_W = 214;
  let tipAnchor = $state<{ x: number; w: number } | null>(null);
  function enterBlock(e: Event, row: TxRow) {
    const el = e.currentTarget as HTMLElement;
    tipAnchor = { x: el.offsetLeft + el.offsetWidth / 2, w: el.parentElement?.clientWidth ?? 0 };
    hoverTx(row.kind, row.n);
  }
  function leaveBlock(row: TxRow) {
    tipAnchor = null;
    unhoverTx(row.kind, row.n);
  }
  function stepTx(delta: 1 | -1) {
    const rows = displayRows;
    if (!rows.length) return;
    const i = selectedTx ? rows.findIndex((r) => isSelected(r)) : -1;
    const next = i < 0 ? rows[delta > 0 ? 0 : rows.length - 1] : rows[i + delta];
    if (!next) return;
    selectedTx = { kind: next.kind, n: next.n };
    document.getElementById(txRowId(next.kind, next.n))?.scrollIntoView({ block: "nearest" });
  }

  const money = (v: number) => fmtMoney(v, position.currency);
  const px = (v: number, frac = 2) => fmtPriceLike(v, position.currency, frac);

  const exitRows = $derived(chronoRows.filter((r) => r.kind === "exit"));
  const winners = $derived.by(() => {
    const w = exitRows.filter((r) => r.pnl > 0);
    return { qty: w.reduce((a, r) => a + r.qty, 0), pnl: w.reduce((a, r) => a + r.pnl, 0) };
  });
  const losers = $derived.by(() => {
    const l = exitRows.filter((r) => r.pnl < 0);
    return { qty: l.reduce((a, r) => a + r.qty, 0), pnl: l.reduce((a, r) => a + r.pnl, 0) };
  });
  const blockTip = $derived.by(() => {
    const h = hoveredTx;
    if (!tipAnchor || !h || h.kind !== "exit") return null;
    const row = exitRows.find((r) => r.n === h.n);
    if (!row) return null;
    const left = Math.max(-8, Math.min(tipAnchor.w - TIP_W + 8, tipAnchor.x - TIP_W / 2));
    const share = row.leg.pct_of_position !== null ? num(row.leg.pct_of_position) : peakQty ? (row.qty / peakQty) * 100 : null;
    return { row, left, arrow: tipAnchor.x - left, share };
  });

  const bestWorst = $derived.by(() => {
    const priced = exitRows.filter((r) => r.price !== null);
    if (priced.length < 2) return null;
    const best = priced.reduce((a, r) => (r.pnl > a.pnl ? r : a));
    const worst = priced.reduce((a, r) => (r.pnl < a.pnl ? r : a));
    return best === worst ? null : { best, worst };
  });

  /** One block per exit, sized by its share of the position, plus what's
   *  still open. */
  const sellBlocks = $derived.by(() => {
    const total = peakQty ?? summary.exitQty;
    if (!total) return [];
    const blocks: { key: string; row: PanelRow | null; pct: number; text: string; title: string; tone: string }[] =
      exitRows.map((r) => {
        const pct = (r.qty / total) * 100;
        const full = `${r.tag} · ${fmtQty(r.qty)} shares${r.price !== null ? ` @ ${px(r.price, 4)}` : ""} · ${money(r.pnl)}`;
        return { key: r.tag, row: r, pct, text: pct >= 30 ? full : pct >= 7 ? r.tag : "", title: full, tone: toneOf(r.pnl) };
      });
    const open = peakQty !== null ? peakQty - summary.exitQty : 0;
    if (open > 0) {
      const pct = (open / total) * 100;
      const t = `${fmtQty(open)} still open`;
      blocks.push({ key: "open", row: null, pct, text: pct >= 12 ? t : "", title: t, tone: "open" });
    }
    return blocks;
  });

  // Where each fill landed within the stock's own range over the days the
  // position was held. Fill prices are put on the bars' split-adjusted
  // scale first, same as selectedMarker.
  const heldFrom = $derived(position.open_date ?? chronoRows[0]?.leg.trade_date ?? null);
  const heldTo = $derived(
    position.is_open ? new Date().toISOString().slice(0, 10) : (position.exit_date ?? heldFrom),
  );
  const priceStrip = $derived.by(() => {
    if (!marketData?.ok || !heldFrom || !heldTo) return null;
    const bars = marketData.bars.filter((b) => b.time >= heldFrom && b.time <= heldTo);
    if (!bars.length) return null;
    const lo = Math.min(...bars.map((b) => b.low));
    const hi = Math.max(...bars.map((b) => b.high));
    if (!(hi > lo)) return null;
    const at = (p: number) => Math.min(100, Math.max(0, ((p - lo) / (hi - lo)) * 100));
    const adj = (p: number, date: string) => splitAdjustedPrice(p, date, splits);
    const entryAdj = entryPx !== null && heldFrom ? adj(entryPx, heldFrom) : null;
    const labelAll = chronoRows.length <= 8;
    const marks = chronoRows
      .filter((r) => r.price !== null)
      .map((r) => ({ row: r, left: at(adj(r.price!, r.leg.trade_date)), showLabel: labelAll }));
    const adjExits = exitRows.filter((r) => r.price !== null);
    const adjQty = adjExits.reduce((a, r) => a + r.qty, 0);
    const avgAdj = adjQty ? adjExits.reduce((a, r) => a + r.qty * adj(r.price!, r.leg.trade_date), 0) / adjQty : null;
    return {
      lo,
      hi,
      loPct: priceMovePct(entryAdj, lo, position.direction),
      hiPct: priceMovePct(entryAdj, hi, position.direction),
      entryLeft: entryAdj !== null ? at(entryAdj) : null,
      avgLeft: avgAdj !== null ? at(avgAdj) : null,
      avgText: summary.avgExit !== null ? px(summary.avgExit) : "",
      marks,
      span: heldFrom === heldTo ? fmtDay(heldFrom) : `${fmtDay(heldFrom)} – ${fmtDay(heldTo)}`,
    };
  });

  // Chart extras: the held days shaded on both charts, the
  // entry price as a line, and one marker per day and letter (W1–3) instead
  // of a stack of labels on a single candle. Built from primitives so a
  // poll that changes nothing hands the charts the same objects.
  const heldRange = $derived(heldFrom && heldTo ? { from: heldFrom, to: heldTo } : null);
  // On a weekly chart the band runs from the entry's week to the exit's:
  // the exit's week is dated after the exit day, so it's snapped to it.
  const chartHeldRange = $derived(
    heldRange && weekly ? { from: heldRange.from, to: chartTime(heldRange.to) } : heldRange,
  );
  // Each buy as its own short dashed line at its own (split-adjusted)
  // fill price -- no average entry. Built from primitives, so the 30s
  // positions poll replacing these objects doesn't redraw the chart.
  const entrySegmentsKey = $derived(
    chronoRows
      .filter((r) => r.kind === "entry" && r.price !== null)
      .map((r) => {
        const price = splitAdjustedPrice(r.price!, r.leg.trade_date, splits);
        const color = legColor("entry", sideClass(r.leg.buy_sell) === "sell", 0);
        return [r.leg.trade_date, price, r.tag, `${r.tag} ${fmtPriceLike(price, position.currency, 2)}`, color].join("|");
      })
      .join(";"),
  );
  const entrySegments = $derived(
    entrySegmentsKey
      ? entrySegmentsKey.split(";").map((row) => {
          const [date, price, tag, text, color] = row.split("|");
          return { date, price: Number(price), tag, text, color };
        })
      : [],
  );
  // Entry line settings: the length presets sit in the daily chart's
  // toolbar; the ··· menu holds On line / On axis and a 1-20 day slider.
  // A length that isn't a preset shows as its own pill beside them.
  const ENTRY_LABEL_OPTIONS: { label: string; value: EntryLabels }[] = [
    { label: "On line", value: "line" },
    { label: "On axis", value: "axis" },
  ];
  const ENTRY_LENGTH_PRESETS = [2, 5, 10];
  const entryHalf = $derived(entryHalfBars($posEntryLength));
  let entryMenuOpen = $state(false);
  let entryCtlEl: HTMLDivElement | undefined = $state();
  // Escape closes just the menu -- caught on the way down, before the side
  // panel's own Escape (which skips anything already handled) closes it.
  function entryMenuKeydown(e: KeyboardEvent) {
    if (entryMenuOpen && e.key === "Escape") {
      e.preventDefault();
      entryMenuOpen = false;
    }
  }
  function entryMenuOutside(e: PointerEvent) {
    if (entryMenuOpen && !entryCtlEl?.contains(e.target as Node)) entryMenuOpen = false;
  }
  const tradeMarkersKey = $derived.by(() => {
    // One marker per day and letter: a day with W1, W2 and L3 shows
    // "W1–2" and "L3"; numbers that skip (W1, W3) are listed, not ranged.
    const groups: { time: string; letter: string; ns: number[]; isSell: boolean; color: string }[] = [];
    // On a weekly chart a whole week's orders share its candle the same way.
    for (const r of chronoRows) {
      const letter = r.tag[0];
      const time = chartTime(r.leg.trade_date);
      const g = groups.find((x) => x.time === time && x.letter === letter);
      if (g) g.ns.push(r.n);
      else {
        const isSell = sideClass(r.leg.buy_sell) === "sell";
        groups.push({ time, letter, ns: [r.n], isSell, color: legColor(r.kind, isSell, r.pnl) });
      }
    }
    const nums = (ns: number[]) =>
      ns.length === 1 ? `${ns[0]}` : ns.every((v, i) => i === 0 || v === ns[i - 1] + 1) ? `${ns[0]}–${ns[ns.length - 1]}` : ns.join(",");
    return JSON.stringify(
      groups.map((g) => ({
        time: g.time,
        label: `${g.letter}${nums(g.ns)}`,
        color: g.color,
        shape: g.isSell ? "arrowDown" : "arrowUp",
        position: g.isSell ? "aboveBar" : "belowBar",
      })),
    );
  });
  const tradeMarkers = $derived(JSON.parse(tradeMarkersKey) as TradeMarker[]);
  /** The chart opens close in on the trade already, so a selected row only
   *  zooms it when the trade spans more than a few months. */
  const selectedFocusDate = $derived.by(() => {
    // A weekly chart already shows the whole trade; zooming to ±45 days
    // would leave a dozen candles.
    if (weekly || !focusRange || !selectedTradeDate) return null;
    const span = (new Date(focusRange.to).getTime() - new Date(focusRange.from).getTime()) / DAY_MS;
    return span > ZOOM_ON_SELECT_DAYS ? selectedTradeDate : null;
  });

  /** A symbol's move from the close before the position opened to the
   *  close on the day it closed (or today) -- for "while you held". */
  function heldChange(bars: OHLCVBar[]): number | null {
    if (!heldFrom || !heldTo || bars.length < 2) return null;
    const i0 = bars.findIndex((b) => b.time >= heldFrom);
    if (i0 < 0) return null;
    const base = i0 > 0 ? bars[i0 - 1].close : bars[i0].open;
    const end = [...bars].reverse().find((b) => b.time <= heldTo);
    if (!end || !base) return null;
    return ((end.close - base) / base) * 100;
  }
  const qqqHeldChange = $derived(heldChange(qqqBars));
  const symbolHeldChange = $derived(heldChange(marketData?.ok ? marketData.bars : []));

  // ── Header ───────────────────────────────────────────────────────────
  /** "Technology › Semiconductors" -- or whichever half Finviz gave back. */
  const classification = $derived(
    companyInfo?.ok ? [companyInfo.sector, companyInfo.industry].filter(Boolean).join(" › ") : "",
  );
  const status = $derived(
    !position.is_open
      ? { label: "Closed", cls: "closed" }
      : position.exit_count > 0
        ? { label: "Open (Partial)", cls: "partial" }
        : { label: "Open (Full)", cls: "full" },
  );
  // "Oct 7, 09:33 → Oct 8, 11:33 · held 26 h · 3 exits" under the symbol.
  const spanLine = $derived.by(() => {
    const at = (date: string, time: string) => `${fmtDay(date)}${time ? `, ${time.slice(0, 5)}` : ""}`;
    const lastExit = position.exit_legs[position.exit_legs.length - 1];
    const from = position.open_date ? at(position.open_date, position.open_time) : "Before the fetched range";
    const to = position.is_open ? "now" : lastExit ? at(lastExit.trade_date, lastExit.trade_time) : "";
    const parts = [to ? `${from} → ${to}` : from];
    const hold = holdText(position);
    if (hold) parts.push(hold);
    if (position.exit_count) parts.push(`${position.exit_count} exit${position.exit_count === 1 ? "" : "s"}`);
    return parts.join(" · ");
  });
  // Under the P&L: the return, and the P&L once commission is taken off
  // (realized_pnl is IBKR's gross figure; commission is stored apart).
  const pnlNote = $derived.by(() => {
    if (position.realized_pnl === null) return "Realized P&L";
    const parts = ["Realized"];
    if (summary.returnPct !== null) parts.push(fmtPct(summary.returnPct));
    const comm = num(position.commission);
    if (comm !== 0) {
      parts.push(`${money(num(position.realized_pnl) + comm)} after ${px(Math.abs(comm))} comm.`);
    }
    return parts.join(" · ");
  });
</script>

<svelte:window onkeydowncapture={entryMenuKeydown} />
<svelte:document onpointerdown={entryMenuOutside} />

{#snippet indexChart()}
    <div class="idx-toolbar">
      <div class="idx-id">
        <span class="idx-ticker">QQQ</span>
        <span class="idx-name">Nasdaq 100</span>
        {#if qqqHeldChange !== null}
          <span class="held-chg">
            · while held: QQQ <b class={toneOf(qqqHeldChange)}>{fmtPct(qqqHeldChange)}</b>{#if symbolHeldChange !== null},
              {position.symbol} <b class={toneOf(symbolHeldChange)}>{fmtPct(symbolHeldChange)}</b>{/if}
          </span>
        {/if}
      </div>
      <ChartBackgroundMenu />
      <div class="idx-chg-wrap">
        <div class="idx-chg {qqqWindowChange !== null ? toneOf(qqqWindowChange) : ''}">
          {qqqWindowChange !== null ? `${qqqWindowChange >= 0 ? "+" : ""}${qqqWindowChange.toFixed(1)}%` : EM_DASH}
        </div>
        <div class="idx-sub">over this window</div>
      </div>
    </div>
    <SymbolChart
      history={qqqChartBars}
      dailyHistory={qqqBars}
      height={qqqH}
      background={$chartBackgroundChoice}
      apsPane={false}
      extendedAlerts={false}
      showTimeAxis
      breadth={BREADTH_MAS}
      breadthHeight={stripH}
      bandRange={chartHeldRange}
      bandLabel={null}
      bandOnTop
      {focusRange}
      onCrosshairMove={reportCrosshair}
      syncCrosshairTime={syncedCrosshair}
      onVisibleRangeChange={reportRange}
      syncVisibleRange={syncedRange}
    />
{/snippet}

{#snippet dailyChart()}
  <div class="chart-toolbar">
    <div>
      <span class="chart-title">{position.symbol} · {weekly ? "1W" : "1D"}</span>
      <span class="chart-sub">{weekly ? "Weekly" : "Daily"} Chart</span>
    </div>
    {#if marketData?.ok}
      <div class="mini-seg tf-seg" role="group" aria-label="Chart timeframe">
        {#each TIMEFRAMES as t (t.value)}
          <button
            class:active={$posChartTimeframe === t.value}
            aria-pressed={$posChartTimeframe === t.value}
            title={t.title}
            onclick={() => posChartTimeframe.set(t.value)}>{t.label}</button
          >
        {/each}
      </div>
    {/if}
    {#if marketData?.ok && entrySegments.length}
      <div class="entry-ctl" bind:this={entryCtlEl}>
        <div class="mini-seg" role="group" aria-label="Entry line length">
          <span class="mini-seg-label">Line</span>
          {#each ENTRY_LENGTH_PRESETS as d (d)}
            <button
              class:active={entryHalf === d}
              aria-pressed={entryHalf === d}
              title="Entry lines run {d} {weekly ? 'weeks' : 'trading days'} either side of each buy"
              onclick={() => posEntryLength.set(d)}>±{d}{barUnit}</button
            >
          {/each}
          {#if !ENTRY_LENGTH_PRESETS.includes(entryHalf)}
            <button class="active" aria-pressed="true" title="Custom length -- change it in the ··· menu" onclick={() => (entryMenuOpen = true)}
              >±{entryHalf}{barUnit}</button
            >
          {/if}
        </div>
        <button
          class="entry-more"
          class:open={entryMenuOpen}
          aria-haspopup="true"
          aria-expanded={entryMenuOpen}
          aria-label="More entry line settings"
          title="More entry line settings"
          onclick={() => (entryMenuOpen = !entryMenuOpen)}>···</button
        >
        {#if entryMenuOpen}
          <div class="entry-menu" role="group" aria-label="Entry line settings">
            <div class="menu-row">
              <span class="menu-label">Price</span>
              <div class="mini-seg">
                {#each ENTRY_LABEL_OPTIONS as o (o.value)}
                  <button class:active={$posEntryLabels === o.value} aria-pressed={$posEntryLabels === o.value} onclick={() => posEntryLabels.set(o.value)}
                    >{o.label}</button
                  >
                {/each}
              </div>
            </div>
            <div class="menu-row">
              <div class="menu-head">
                <span class="menu-label">Custom length</span>
                <span class="menu-val">±{entryHalf} {weekly ? "weeks" : "trading days"}</span>
              </div>
              <input
                type="range"
                min={ENTRY_LENGTH_MIN}
                max={ENTRY_LENGTH_MAX}
                step="1"
                value={entryHalf}
                aria-label="Entry line length, {weekly ? 'weeks' : 'trading days'} either side of each buy"
                oninput={(e) => posEntryLength.set(Number(e.currentTarget.value))}
              />
              <div class="menu-scale"><span>1</span><span>5</span><span>10</span><span>20</span></div>
            </div>
            <span class="menu-note">Remembered for every position.</span>
          </div>
        {/if}
      </div>
    {/if}
    {#if marketData?.ok}
      <!-- The chart opens on the trade's own window, so its headline is the
           move across that window, like QQQ's beside it. -->
      <div class="chart-headline">
        <div class="chart-headline-val {toneOf(symbolWindowChange ?? 0)}">
          {symbolWindowChange !== null ? fmtPct(symbolWindowChange, 1) : EM_DASH}
        </div>
        <div class="chart-headline-sub">over this window</div>
      </div>
    {/if}
  </div>

  {#if marketDataLoading}
    <SkeletonCard height={dailyH} rows={0} />
  {:else if marketData?.ok}
    <SymbolChart
      history={symbolChartBars}
      height={dailyH}
      {tradeMarkers}
      {focusRange}
      {selectedMarker}
      focusDate={selectedFocusDate}
      bandRange={chartHeldRange}
      bandLabel={weekly ? null : "Held"}
      bandOnTop
      {entrySegments}
      entryLabels={$posEntryLabels}
      entryHalfBars={entryHalf}
      onCrosshairMove={reportCrosshair}
      syncCrosshairTime={syncedCrosshair}
      onVisibleRangeChange={reportRange}
      syncVisibleRange={syncedRange}
    />
  {:else}
    <div class="chart-empty">
      <div class="chart-empty-title">No price chart available for {position.symbol}</div>
      <div class="chart-empty-body">
        {marketData?.error ||
          "This dashboard only fetches trade fills and P&L (Flex statements and IB Gateway) -- charting needs a separate market-data source, which isn't reachable right now."}
      </div>
    </div>
  {/if}
{/snippet}

{#snippet glance()}
  {@const entryWord = isShort ? "Shorted" : "Bought"}
  {@const exitWord = isShort ? "Covered" : "Sold"}
  <div class="glance">
    <div class="flow">
      <div class="flow-cell">
        <span class="g-lbl">{entryWord}</span>
        <span class="flow-val">
          {#if peakQty !== null && entryPx !== null}{fmtQty(peakQty)} @ {px(entryPx)}{:else}{EM_DASH}{/if}
        </span>
        <span class="flow-sub">
          {#if peakQty !== null && entryPx !== null}{px(peakQty * entryPx)}{:else}Before the fetched range{/if}
        </span>
      </div>
      <span class="flow-arrow" aria-hidden="true">→</span>
      <div class="flow-cell">
        <span class="g-lbl">{exitWord}</span>
        <span class="flow-val">{summary.avgExit !== null ? `avg ${px(summary.avgExit)}` : EM_DASH}</span>
        <span class="flow-sub">
          {summary.exitQty
            ? `${px(summary.proceeds)}${position.is_open && peakQty ? ` · ${fmtQty(summary.exitQty)} of ${fmtQty(peakQty)}` : ""}`
            : "Nothing yet"}
        </span>
      </div>
      <span class="flow-arrow" aria-hidden="true">→</span>
      <div class="flow-cell">
        <span class="g-lbl">Result</span>
        <span class="flow-val {summary.returnPct !== null ? toneOf(summary.returnPct) : ''}">
          {summary.returnPct !== null ? fmtPct(summary.returnPct) : EM_DASH}
        </span>
        <span class="flow-sub">
          Comm. {num(position.commission) !== 0 ? px(Math.abs(num(position.commission))) : EM_DASH}
        </span>
      </div>
    </div>

    {#if sellBlocks.length}
      <div class="g-sec">
        <span class="g-lbl">How the {peakQty !== null ? `${fmtQty(peakQty)} ` : ""}shares were {exitWord.toLowerCase()}</span>
        {#if winners.qty || losers.qty}
          <div class="wl">
            {#if winners.qty}<span class="pos">{money(winners.pnl)} on {fmtQty(winners.qty)} shares{peakQty ? ` (${Math.round((winners.qty / peakQty) * 100)}%)` : ""}</span>{/if}
            {#if losers.qty}<span class="neg">{money(losers.pnl)} on {fmtQty(losers.qty)} shares{peakQty ? ` (${Math.round((losers.qty / peakQty) * 100)}%)` : ""}</span>{/if}
          </div>
        {/if}
        <div class="blocks-wrap">
          <div class="blocks">
            {#each sellBlocks as b (b.key)}
              {#if b.row}
                {@const row = b.row}
                <button
                  type="button"
                  class="block tx-pick {b.tone}"
                  class:dim={hoveredTx ? !isHovered(row) : selectedTx !== null && !isSelected(row)}
                  class:lift={isHovered(row)}
                  class:on={isSelected(row)}
                  style="flex: {b.pct} 1 0px"
                  aria-label={b.title}
                  aria-pressed={isSelected(row)}
                  onmouseenter={(e) => enterBlock(e, row)}
                  onmouseleave={() => leaveBlock(row)}
                  onfocus={(e) => enterBlock(e, row)}
                  onblur={() => leaveBlock(row)}
                  onclick={() => toggleSelectedTx(row.kind, row.n)}>{#if b.text}<span>{b.text}</span>{/if}</button
                >
              {:else}
                <span class="block open" style="flex: {b.pct} 1 0px" title={b.title}>{#if b.text}<span>{b.text}</span>{/if}</span>
              {/if}
            {/each}
          </div>
          {#if blockTip}
            {@const t = blockTip.row}
            <div class="tip" role="tooltip" style="left:{blockTip.left}px; width:{TIP_W}px">
              <div class="tip-top">
                <span class="tip-chip {toneOf(t.pnl)}">{t.tag}</span>
                {sideLabel(t.leg.buy_sell)} · {dayTitle(t.leg.trade_date)}{t.leg.trade_time ? `, ${t.leg.trade_time}` : ""}
              </div>
              <div class="tip-main">{fmtQty(t.qty)} shares @ {t.price !== null ? px(t.price, 4) : EM_DASH}</div>
              <div class="tip-pnl">
                <b class={toneOf(t.pnl)}>{money(t.pnl)}</b>{t.vsEntry !== null ? ` · ${fmtPct(t.vsEntry)} vs entry` : ""}
              </div>
              {#if blockTip.share !== null || t.held !== null}
                <div class="tip-sub">
                  {[
                    blockTip.share !== null ? `${blockTip.share.toFixed(1)}% of the position` : "",
                    t.held !== null ? `${fmtQty(t.held)} held after` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              {/if}
              <div class="tip-hint">{isSelected(t) ? "Click to clear the mark" : "Click to mark it on the chart"}</div>
              <span class="tip-arrow" style="left:{blockTip.arrow}px"></span>
            </div>
          {/if}
        </div>
        {#if bestWorst}
          <p class="g-note">
            Best exit {bestWorst.best.tag} at {px(bestWorst.best.price!, 4)}{bestWorst.best.vsEntry !== null
              ? ` (${fmtPct(bestWorst.best.vsEntry)} vs entry)`
              : ""}, worst {bestWorst.worst.tag} at {px(bestWorst.worst.price!, 4)}{bestWorst.worst.vsEntry !== null
              ? ` (${fmtPct(bestWorst.worst.vsEntry)})`
              : ""}.
          </p>
        {/if}
      </div>
    {/if}

    {#if priceStrip}
      <div class="g-sec">
        <!-- The range sits on the title line, not under the strip's ends,
             where an entry near the low or high would land on top of it. -->
        <div class="g-head">
          <span class="g-lbl">Your prices within the {priceStrip.span} range</span>
          <span
            class="g-range"
            title="Low {px(priceStrip.lo)}{priceStrip.loPct !== null ? ` (${fmtPct(priceStrip.loPct)} vs entry)` : ''} · High {px(priceStrip.hi)}{priceStrip.hiPct !== null ? ` (${fmtPct(priceStrip.hiPct)} vs entry)` : ''}"
            >{px(priceStrip.lo)} – {px(priceStrip.hi)}</span
          >
        </div>
        <div class="strip">
          <div
            class="strip-track"
            style={priceStrip.entryLeft !== null
              ? `background: linear-gradient(90deg, rgba(var(--${isShort ? "up" : "dn"}-rgb),0.25), var(--surface-06) ${priceStrip.entryLeft}%, rgba(var(--${isShort ? "dn" : "up"}-rgb),0.25))`
              : ""}
          ></div>
          {#if priceStrip.avgLeft !== null}
            <span class="strip-avg" style="left:{priceStrip.avgLeft}%"></span>
            <span class="strip-avg-lbl" class:flip={priceStrip.avgLeft > 70} style="left:{priceStrip.avgLeft}%">avg exit {priceStrip.avgText}</span>
          {/if}
          {#each priceStrip.marks as m (m.row.tag)}
            {@const on = isSelected(m.row)}
            {@const hov = isHovered(m.row)}
            <button
              type="button"
              class="strip-mark tx-pick {m.row.kind === 'entry' ? 'entry' : toneOf(m.row.pnl)}"
              class:labeled={m.showLabel || on || hov}
              class:on
              class:hov
              style="left:{m.left}%"
              title="{m.row.tag} · {px(m.row.price!, 4)}"
              aria-label="{m.row.tag} at {px(m.row.price!, 4)}"
              onmouseenter={() => hoverTx(m.row.kind, m.row.n)}
              onmouseleave={() => unhoverTx(m.row.kind, m.row.n)}
              onfocus={() => hoverTx(m.row.kind, m.row.n)}
              onblur={() => unhoverTx(m.row.kind, m.row.n)}
              onclick={() => toggleSelectedTx(m.row.kind, m.row.n)}>{m.showLabel || on || hov ? m.row.tag : ""}</button
            >
          {/each}
        </div>
      </div>
    {/if}
  </div>
{/snippet}

{#snippet txTable()}
  <div class="tt-head">
    <div class="tt-title">
      <span>Transactions</span>
      <span class="tt-hint">click to mark on the chart</span>
    </div>
    <button type="button" class="sort-btn" onclick={() => (oldestFirst = !oldestFirst)}>
      {oldestFirst ? "Oldest first" : "Newest first"} ⇅
    </button>
  </div>
  <div class="tt" role="table" aria-label="Orders">
    <div class="tt-row tt-cols" role="row">
      <span role="columnheader">Leg</span>
      <span role="columnheader">Time</span>
      <span role="columnheader">Side</span>
      <span role="columnheader" class="r">Qty</span>
      <span role="columnheader" class="r">Price</span>
      <span role="columnheader" class="r">P&amp;L</span>
      <span role="columnheader" class="r">Held</span>
    </div>
    {#each dayGroups as g (g.date)}
      {@const abv50 = $breadthLookups.at50(g.date)}
      {@const abv200 = $breadthLookups.at200(g.date)}
      <div class="tt-day" role="row">
        <span class="day-title">
          {dayTitle(g.date)}
          {#if g.tag}<span class="day-tag">{g.tag}</span>{/if}
        </span>
        {#if abv50 !== null || abv200 !== null}
          <span
            class="day-abv"
            class:entry={g.tag !== null}
            title="ABV/50 and ABV/200 at the close before {fmtFullDate(g.date)}: the share of stocks above their 50- and 200-day averages"
          >
            {#if abv50 !== null}<span class="abv-ma">50</span><BreadthReading value={abv50} />{/if}
            {#if abv200 !== null}<span class="abv-ma">200</span><BreadthReading value={abv200} />{/if}
          </span>
        {/if}
        <span class="day-pnl">
          {#if g.hasExit}
            <span class="day-pill {toneOf(g.pnl)}" title="P&L on {dayTitle(g.date)}">{money(g.pnl)}</span>
          {/if}
        </span>
      </div>
      {#each g.rows as r (r.tag)}
        {@const on = isSelected(r)}
        {@const amount = grossAmount(r.leg.price, r.leg.quantity, r.leg.buy_sell)}
        <div
          id={txRowId(r.kind, r.n)}
          class="tt-row tx-row"
          class:selected={on}
          class:previewed={!on && isHovered(r)}
          role="row"
          tabindex="-1"
          onmouseenter={() => hoverTx(r.kind, r.n)}
          onmouseleave={() => unhoverTx(r.kind, r.n)}
          onclick={() => toggleSelectedTx(r.kind, r.n)}
          onkeydown={(e) => e.key === "Enter" && toggleSelectedTx(r.kind, r.n)}
        >
          <span role="cell"><span class="leg-chip {r.kind === 'entry' ? 'entry' : toneOf(r.pnl)}">{r.tag}</span></span>
          <span role="cell" class="dim">{r.leg.trade_time || EM_DASH}</span>
          <span role="cell" class="side-cell">
            <span class="side {sideClass(r.leg.buy_sell)}">{sideLabel(r.leg.buy_sell)}</span>
            {#if r.session}<span class="session" title="Outside 9:30–16:00, reading the statement's times as US Eastern">{r.session}</span>{/if}
          </span>
          <span role="cell" class="r">{fmtQty(r.qty)}</span>
          <span role="cell" class="r strong">{r.price !== null ? px(r.price) : EM_DASH}</span>
          <span role="cell" class="r strong {r.kind === 'exit' ? toneOf(r.pnl) : 'dash'}">{r.kind === "exit" ? money(r.pnl) : EM_DASH}</span>
          <span role="cell" class="r held">
            {#if r.held !== null && peakQty}
              <span class="held-bar"><span style="width:{(r.held / peakQty) * 100}%"></span></span>{fmtQty(r.held)}
            {:else}{EM_DASH}{/if}
          </span>
        </div>
        {#if on}
          <div class="tt-detail">
            <span class="strong">{r.price !== null ? px(r.price, 4) : EM_DASH}</span>
            {#if amount !== null} · {px(Math.abs(amount))}{/if}
            {#if r.vsEntry !== null} · <span class={toneOf(r.vsEntry)}>{fmtPct(r.vsEntry)} vs entry</span>{/if}
            {#if r.leg.pct_of_position !== null} · {num(r.leg.pct_of_position).toFixed(1)}% of the position{/if}
            <br />
            {r.leg.fill_count} fill{r.leg.fill_count === 1 ? "" : "s"}
            · Commission {num(r.leg.commission) !== 0 ? px(Math.abs(num(r.leg.commission))) : EM_DASH}
            {#if r.leg.ib_order_id} · Order {r.leg.ib_order_id}{/if}
          </div>
        {/if}
      {/each}
    {/each}
    <div class="tt-total" role="row">
      <span>
        Total <span class="dim"
          >· {chronoRows.length} order{chronoRows.length === 1 ? "" : "s"}{num(position.commission) !== 0
            ? ` · comm. ${px(Math.abs(num(position.commission)))}`
            : ""}</span
        >
      </span>
      {#if position.realized_pnl !== null}
        <span class={toneOf(num(position.realized_pnl))}>{money(num(position.realized_pnl))}</span>
      {/if}
    </div>
  </div>
{/snippet}

<div class="head">
  <div class="head-left">
    <div class="title-row">
      <h2>{position.symbol}</h2>
      <span class="tag">{position.asset_category}</span>
      <span class="dir {position.direction}">{position.direction.toUpperCase()}</span>
      <span class="status {status.cls}">{status.label}</span>
      {#if position.is_carry_in}
        <span
          class="badge"
          title="Opened before the fetched date range -- entry date, price and true position size are unknown"
        >
          CARRY-IN
        </span>
      {/if}
    </div>
    <div class="subtitle">
      {spanLine}{#if classification}<span class="sector">{` · ${classification}`}</span>{/if}
    </div>
  </div>
  <div class="head-right">
    <div class="total {position.realized_pnl === null ? '' : toneOf(num(position.realized_pnl))}">
      {position.realized_pnl === null ? "open" : fmtMoney(num(position.realized_pnl), position.currency)}
    </div>
    <div class="total-lbl">{pnlNote}</div>
  </div>
</div>

<div class="split" class:one={oneCol} bind:this={splitEl}>
  <div class="col">
    <div class="panel glance-panel">{@render glance()}</div>
    <div class="panel">{@render txTable()}</div>
    <div class="panel"><JournalCard {position} /></div>
  </div>
  <div class="col col-charts" bind:this={chartsEl} style:top="{stickyTop}px">
    <div class="panel">{@render dailyChart()}</div>
    {#if showIndex}
      <div class="panel">{@render indexChart()}</div>
    {/if}
  </div>
</div>

<style>
  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 14px;
  }
  .head-left {
    min-width: 0;
  }
  .title-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  h2 {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: var(--weight-bold);
    letter-spacing: -0.01em;
  }
  .tag {
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    color: var(--dim-45);
  }
  .subtitle {
    margin-top: 4px;
    font-size: var(--text-xs);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .sector {
    color: var(--dim-45);
  }
  .dir {
    display: inline-block;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.04em;
    padding: 3px 9px;
    border-radius: var(--radius-pill);
    background: var(--accent-bg);
    color: var(--accent);
  }
  .dir.short {
    background: var(--ai-bg);
    color: var(--ai);
  }
  .status {
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.03em;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    white-space: nowrap;
  }
  .status.closed {
    color: var(--dim-45);
    border: 1px dashed var(--border);
  }
  .status.full {
    color: var(--accent);
    background: var(--accent-bg);
  }
  .status.partial {
    color: var(--amber);
    background: var(--amber-bg);
  }
  .badge {
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.04em;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    color: var(--dim-45);
    border: 1px dashed var(--border);
    cursor: help;
  }
  .head-right {
    text-align: right;
    flex: none;
  }
  .total {
    font-size: var(--text-xl);
    font-weight: var(--weight-bold);
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .total.pos {
    color: var(--up);
  }
  .total.neg {
    color: var(--dn);
  }
  .total.flat {
    color: var(--text);
  }
  .total-lbl {
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }


  /* Trade + transactions left, charts right. The chart column sticks to
     the top of the scroll, so a long transaction list scrolls past the
     charts instead of taking them with it. */
  .split {
    display: grid;
    grid-template-columns: 440px minmax(0, 1fr);
    gap: 16px;
    align-items: start;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .col-charts {
    position: sticky;
    top: 0;
  }
  /* One column (a narrow panel or window): the charts go first, so they stay in view
     above the trade and its transactions. */
  .split.one {
    grid-template-columns: minmax(0, 1fr);
  }
  .split.one .col-charts {
    position: static;
    order: -1;
  }

  .panel {
    background: var(--surface);
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
    overflow: hidden;
  }

  .side {
    font-weight: var(--weight-semibold);
  }
  .side.buy {
    color: var(--accent);
  }
  .side.sell {
    color: var(--dn);
  }
  /* The Background menu sits right, before the window's change. */
  .idx-toolbar :global(.bg-menu) {
    margin-left: auto;
    margin-right: 12px;
    align-self: center;
  }
  .idx-toolbar {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 18px 6px;
  }
  .idx-id {
    display: flex;
    align-items: baseline;
    gap: 7px;
  }
  .idx-ticker {
    font-size: var(--text-md);
    font-weight: var(--weight-bold);
  }
  .idx-name {
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .idx-chg-wrap {
    text-align: right;
  }
  .idx-chg {
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
  }
  .idx-chg.pos {
    color: var(--up);
  }
  .idx-chg.neg {
    color: var(--dn);
  }
  .idx-chg.flat {
    color: var(--text);
  }
  .idx-sub {
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }
  .chart-toolbar {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 18px;
    border-bottom: 1px solid var(--border-05);
  }
  .chart-title {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
  }
  .chart-sub {
    font-size: var(--text-2xs);
    color: var(--dim-45);
    margin-left: 6px;
  }
  .chart-headline {
    text-align: right;
  }
  /* Between the title and the headline: the length presets, then the
     ··· menu with the rest of the entry line settings. */
  .tf-seg {
    align-self: center;
    flex: none;
  }
  .entry-ctl {
    position: relative;
    margin-left: auto;
    align-self: center;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mini-seg {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
    background: var(--surface);
  }
  .mini-seg-label {
    padding: 4px 8px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--dim-55);
    display: inline-flex;
    align-items: center;
  }
  .mini-seg button {
    padding: 4px 9px;
    border: none;
    border-left: 1px solid var(--border-05);
    background: transparent;
    color: var(--dim-70);
    font-family: var(--font-sans);
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: pointer;
  }
  .mini-seg > :first-child {
    border-left: none;
  }
  .mini-seg button:hover:not(.active) {
    color: var(--ink);
    background: rgba(12, 13, 16, 0.04);
  }
  .mini-seg button.active {
    background: var(--ink);
    color: #fff;
    font-weight: var(--weight-semibold);
  }
  .entry-more {
    width: 28px;
    height: 25px;
    border: 1px solid rgba(91, 108, 255, 0.45);
    border-radius: 6px;
    background: rgba(91, 108, 255, 0.06);
    color: #5b6cff;
    font-size: 14px;
    font-weight: var(--weight-bold);
    letter-spacing: 1px;
    line-height: 1;
    cursor: pointer;
  }
  .entry-more:hover,
  .entry-more.open {
    border-color: #5b6cff;
    background: rgba(91, 108, 255, 0.16);
  }
  .entry-menu {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    z-index: 10;
    width: 260px;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 12px 32px rgba(12, 13, 16, 0.16);
    text-align: left;
  }
  .menu-row {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }
  .menu-head {
    align-self: stretch;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .menu-label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .menu-val {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }
  .entry-menu input[type="range"] {
    align-self: stretch;
    margin: 2px 0 0;
    accent-color: #5b6cff;
    cursor: pointer;
  }
  /* Positions of 1, 5, 10 and 20 on a 1-20 track. */
  .menu-scale {
    position: relative;
    align-self: stretch;
    height: 12px;
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .menu-scale span {
    position: absolute;
    transform: translateX(-50%);
  }
  .menu-scale span:nth-child(1) {
    left: 0;
    transform: none;
  }
  .menu-scale span:nth-child(2) {
    left: 21%;
  }
  .menu-scale span:nth-child(3) {
    left: 47.4%;
  }
  .menu-scale span:nth-child(4) {
    right: 0;
    transform: none;
  }
  .menu-note {
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .chart-headline-val {
    font-size: var(--text-2lg);
    font-weight: var(--weight-bold);
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
  }
  .chart-headline-val.pos {
    color: var(--up);
  }
  .chart-headline-val.neg {
    color: var(--dn);
  }
  .chart-headline-val.flat {
    color: var(--text);
  }
  .chart-headline-sub {
    font-size: var(--text-2xs);
    color: var(--dim-45);
  }

  .held-chg {
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .held-chg b {
    font-weight: var(--weight-bold);
  }

  /* ── At-a-glance card ── */
  .glance {
    padding: 14px 16px 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .g-lbl {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .flow {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 14px minmax(0, 1fr) 14px minmax(0, 0.8fr);
    align-items: start;
    gap: 4px;
  }
  .flow-cell {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .flow-val {
    font-size: var(--text-md);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .flow-sub {
    font-size: var(--text-2xs);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .flow-arrow {
    padding-top: 15px;
    text-align: center;
    color: var(--dim-35);
  }
  .g-sec {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .wl {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
  }
  /* Each block grows by its share of the position, so the 3px gaps come
     out of the row instead of pushing a many-exit trade past the card. */
  .blocks {
    display: flex;
    gap: 3px;
    height: 24px;
  }
  .block {
    min-width: 3px;
    border: none;
    border-radius: 5px;
    /* No padding on the block itself: it would count toward each block's
       width and flatten the proportions on a many-exit trade. */
    padding: 0;
    font: inherit;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    color: #fff;
    text-align: left;
    white-space: nowrap;
    overflow: hidden;
    cursor: pointer;
    background: var(--dim-35);
    display: flex;
    align-items: center;
  }
  .block > span {
    padding: 0 7px;
  }
  .block.pos {
    background: var(--up);
  }
  .block.neg {
    background: var(--dn);
  }
  .block.open {
    background: var(--surface-10);
    color: var(--dim-55);
    cursor: default;
  }
  .block.dim {
    opacity: 0.45;
  }
  .block {
    transition:
      transform 0.12s,
      box-shadow 0.12s,
      opacity 0.12s;
  }
  .block.lift {
    transform: translateY(-2px);
    box-shadow: 0 4px 10px rgba(var(--ink-rgb), 0.25);
  }
  .block.lift.on {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--ink),
      0 4px 10px rgba(var(--ink-rgb), 0.25);
  }
  @media (prefers-reduced-motion: reduce) {
    .block {
      transition: none;
    }
    .block.lift {
      transform: none;
    }
  }

  /* The sell bar's tooltip: dark, above the hovered block. */
  .blocks-wrap {
    position: relative;
  }
  /* The tooltip can be taller than the space above the bar inside the
     card, so this card doesn't clip -- nothing else in it overflows. */
  .glance-panel {
    overflow: visible;
  }
  .tip {
    position: absolute;
    bottom: 32px;
    z-index: 5;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: var(--ink);
    color: var(--on-ink);
    box-shadow: 0 8px 24px rgba(var(--ink-rgb), 0.28);
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .tip-top {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-2xs);
    opacity: 0.75;
  }
  .tip-chip {
    padding: 1px 5px;
    border-radius: 4px;
    font-weight: var(--weight-bold);
    color: #fff;
    background: var(--dim-45);
  }
  .tip-chip.pos {
    background: var(--up);
  }
  .tip-chip.neg {
    background: var(--dn);
  }
  .tip-main {
    font-size: var(--text-md);
    font-weight: var(--weight-bold);
  }
  .tip-pnl {
    font-size: var(--text-xs);
  }
  .tip-pnl b.pos {
    color: #4ade80;
  }
  .tip-pnl b.neg {
    color: #f87171;
  }
  .tip-sub {
    font-size: var(--text-2xs);
    opacity: 0.75;
  }
  .tip-hint {
    margin-top: 2px;
    padding-top: 6px;
    border-top: 1px solid rgba(255, 255, 255, 0.14);
    font-size: var(--text-2xs);
    opacity: 0.6;
  }
  .tip-arrow {
    position: absolute;
    bottom: -5px;
    width: 10px;
    height: 10px;
    margin-left: -5px;
    background: var(--ink);
    transform: rotate(45deg);
  }
  .block.on {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--ink);
  }
  .block:focus-visible,
  .strip-mark:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .g-note {
    margin: 0;
    font-size: var(--text-xs);
    line-height: 1.45;
    color: var(--dim-70);
  }
  .strip {
    position: relative;
    height: 50px;
    margin: 0 14px;
  }
  .strip-track {
    position: absolute;
    left: 0;
    right: 0;
    top: 22px;
    height: 6px;
    border-radius: 3px;
    background: var(--surface-06);
  }
  .strip-avg {
    position: absolute;
    top: 4px;
    height: 28px;
    border-left: 2px dotted var(--dim-45);
  }
  .strip-avg-lbl {
    position: absolute;
    top: 2px;
    margin-left: 6px;
    font-size: var(--text-2xs);
    color: var(--dim-55);
    white-space: nowrap;
  }
  .strip-avg-lbl.flip {
    margin-left: 0;
    transform: translateX(calc(-100% - 6px));
  }
  .strip-mark {
    position: absolute;
    top: 21px;
    width: 8px;
    height: 8px;
    padding: 0;
    border: 2px solid var(--surface);
    border-radius: 999px;
    transform: translateX(-50%);
    background: var(--dim-45);
    color: #fff;
    font: inherit;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    line-height: 1;
    cursor: pointer;
  }
  .strip-mark.entry {
    background: var(--accent);
  }
  .strip-mark.pos {
    background: var(--up);
  }
  .strip-mark.neg {
    background: var(--dn);
  }
  /* Labeled tags sit above the track for exits, below it for entries. */
  .strip-mark.labeled {
    top: 0;
    width: auto;
    height: auto;
    padding: 3px 5px;
    border: none;
    border-radius: 4px;
  }
  .strip-mark.labeled.entry {
    top: 32px;
  }
  .strip-mark.on {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--ink);
    z-index: 1;
  }
  .strip-mark.hov:not(.on) {
    box-shadow: 0 2px 6px rgba(var(--ink-rgb), 0.25);
    z-index: 1;
  }
  .g-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .g-range {
    font-size: var(--text-2xs);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: help;
  }

  /* ── Transactions table ── */
  .tt-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 12px;
    border-bottom: 1px solid var(--border-05);
  }
  .tt-title {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
  }
  .tt-hint {
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    color: var(--dim-55);
  }
  .sort-btn {
    border: 1px solid var(--border-12);
    border-radius: var(--radius-sm);
    background: var(--surface);
    padding: 4px 9px;
    font: inherit;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--text);
    cursor: pointer;
  }
  .sort-btn:hover {
    background: var(--surface-04);
  }
  .tt {
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }
  .tt-row {
    display: grid;
    grid-template-columns: 34px 60px minmax(0, 1fr) 40px 64px 76px 62px;
    column-gap: 4px;
    align-items: center;
    padding: 7px 12px;
    border-bottom: 1px solid var(--border-05);
  }
  .tt-cols {
    padding-top: 6px;
    padding-bottom: 6px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .tt .r {
    text-align: right;
  }
  .tt .dim {
    color: var(--dim-55);
  }
  .tt .strong {
    font-weight: var(--weight-semibold);
  }
  .tt .pos,
  .wl .pos,
  .held-chg .pos,
  .flow-val.pos {
    color: var(--up);
  }
  .tt .neg,
  .wl .neg,
  .held-chg .neg,
  .flow-val.neg {
    color: var(--dn);
  }
  .tt .dash {
    color: var(--dim-35);
  }
  .tt-day {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 26px;
    box-sizing: border-box;
    padding: 3px 12px;
    background: var(--surface-02);
    border-bottom: 1px solid var(--border-05);
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
  }
  .day-title {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .day-tag {
    padding: 1px 5px;
    border-radius: 3px;
    font-size: 9px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--accent);
    background: var(--accent-bg);
  }
  /* The day's P&L as a tinted pill. */
  /* That morning's market: ABV/50 and ABV/200 at the close before the day,
     as in the Positions table. Outlined on a day with entries. */
  .day-abv {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    margin-left: auto;
    padding: 1px 7px;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-sm);
    background: var(--surface);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }
  .day-abv.entry {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  }
  /* Fixed width so every day's readings line up, with a fixed slot for the
     day's P&L after them, kept on days that sold nothing. */
  .day-abv :global(.val) {
    display: inline-block;
    min-width: 3.4em;
    text-align: right;
  }
  .day-pnl {
    display: flex;
    justify-content: flex-end;
    flex: none;
    min-width: 84px;
  }
  .abv-ma {
    font-size: 9px;
    font-weight: var(--weight-bold);
    color: var(--dim-45);
  }
  .abv-ma:not(:first-child) {
    margin-left: 5px;
  }
  .day-pill {
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    font-variant-numeric: tabular-nums;
    background: var(--surface-06);
  }
  .tt .day-pill.pos {
    background: var(--up-bg);
  }
  .tt .day-pill.neg {
    background: var(--dn-bg);
  }
  .tt-row.tx-row {
    cursor: pointer;
    border-top: none;
    font-size: var(--text-xs);
  }
  .tt-row.tx-row:hover {
    background: var(--surface-02);
  }
  .tt-row.tx-row.previewed {
    background: var(--accent-bg);
    box-shadow: inset 3px 0 0 rgba(91, 108, 255, 0.45);
  }
  .tt-row.tx-row.selected {
    background: var(--accent-bg);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .leg-chip {
    display: inline-block;
    min-width: 22px;
    padding: 2px 4px;
    border-radius: 4px;
    text-align: center;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    color: var(--dim-55);
    background: var(--surface-06);
  }
  .leg-chip.entry {
    color: var(--accent);
    background: var(--accent-bg);
  }
  .leg-chip.pos {
    color: var(--up);
    background: var(--up-bg);
  }
  .leg-chip.neg {
    color: var(--dn);
    background: var(--dn-bg);
  }
  .side-cell {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }
  .session {
    padding: 1px 4px;
    border-radius: 3px;
    font-size: 9px;
    font-weight: var(--weight-bold);
    white-space: nowrap;
    color: var(--ai);
    background: var(--ai-bg);
  }
  .tt .held {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 5px;
    color: var(--dim-55);
    font-size: var(--text-2xs);
  }
  .held-bar {
    width: 18px;
    height: 5px;
    border-radius: 3px;
    background: var(--surface-06);
    overflow: hidden;
    flex: none;
  }
  .held-bar span {
    display: block;
    height: 100%;
    background: var(--accent);
  }
  .tt-detail {
    padding: 6px 12px 8px 50px;
    background: var(--accent-bg);
    box-shadow: inset 3px 0 0 var(--accent);
    border-bottom: 1px solid var(--border-05);
    font-size: var(--text-2xs);
    line-height: 1.6;
    color: var(--dim-55);
  }
  .tt-detail .strong {
    color: var(--text);
  }
  .tt-total {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    font-weight: var(--weight-bold);
  }
  .tt-total .dim {
    font-weight: var(--weight-semibold);
  }

  .chart-empty {
    padding: 60px 40px;
    text-align: center;
  }
  .chart-empty-title {
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    color: var(--text);
    margin-bottom: 8px;
  }
  .chart-empty-body {
    font-size: var(--text-xs);
    color: var(--dim-55);
    line-height: 1.6;
    max-width: 46ch;
    margin: 0 auto;
  }
</style>
