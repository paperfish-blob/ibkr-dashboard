<script lang="ts">
  /**
   * One position's stats, entry/exit transactions and charts (QQQ above the
   * symbol's own daily chart) -- the body of the position detail page, shared
   * with the Positions page's side panel so both always show the same thing.
   *
   * `layout="page"` is the detail page's two columns (stats + transactions
   * beside the charts, QQQ above the daily chart); `layout="panel"` stacks
   * stats, charts (the daily chart first, QQQ under it), then transactions
   * for the narrower side panel.
   */
  import SkeletonCard from "./SkeletonCard.svelte";
  import SymbolChart from "./SymbolChart.svelte";
  import {
    fmtFullDate,
    fmtMoney,
    fmtPriceLike,
    fmtQty,
    grossAmount,
    num,
    sideClass,
    sideLabel,
    toneOf,
    EM_DASH,
  } from "$lib/format";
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
    layout?: "page" | "panel";
    /** Sector/industry, fetched here and handed back up for the caller's
     *  own header. */
    companyInfo?: CompanyInfoResult | null;
  }
  let { position, layout = "page", companyInfo = $bindable(null) }: Props = $props();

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

  const entryAmount = $derived(
    grossAmount(position.entry_price, position.quantity, position.direction === "short" ? "SELL" : "BUY"),
  );

  // Clicking a transaction row pins a price line on the chart at that leg's
  // fill price -- click again (or switch position) to clear it.
  let selectedTx = $state<{ kind: "entry" | "exit"; n: number } | null>(null);
  $effect(() => {
    void posKey;
    selectedTx = null;
  });
  function toggleSelectedTx(kind: "entry" | "exit", n: number) {
    selectedTx = selectedTx?.kind === kind && selectedTx?.n === n ? null : { kind, n };
  }
  // Once a row is selected, Up/Down steps to the neighboring row -- txRows
  // is already in the same newest-first order the list renders in, so
  // "next in the array" is "down on screen".
  function stepSelectedTx(delta: 1 | -1) {
    if (!selectedTx) return;
    const i = txRows.findIndex((r) => r.kind === selectedTx!.kind && r.n === selectedTx!.n);
    const next = txRows[i + delta];
    if (!next) return;
    selectedTx = { kind: next.kind, n: next.n };
    document.getElementById(txRowId(next.kind, next.n))?.scrollIntoView({ block: "nearest" });
  }
  function txRowId(kind: "entry" | "exit", n: number) {
    return `tx-row-${kind}-${n}`;
  }
  // Capture phase, so this runs before any bubble-phase window listener --
  // the side panel uses Up/Down to step between positions, and checks
  // defaultPrevented to leave the keys alone while a transaction row here
  // has them.
  function handleTxKeydown(e: KeyboardEvent) {
    if (!selectedTx || e.defaultPrevented) return;
    if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      stepSelectedTx(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      stepSelectedTx(-1);
    }
  }
  // A click anywhere outside a transaction row clears the selection -- the
  // row's own click (handled by toggleSelectedTx) already ran by the time
  // this bubbles up to window, so this only fires for clicks that started
  // outside every row.
  function handleOutsideClick(e: MouseEvent) {
    if (selectedTx && !(e.target as HTMLElement).closest(".tx-row")) {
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
    if (!selectedTx) return null;
    const row = txRows.find((r) => r.kind === selectedTx!.kind && r.n === selectedTx!.n);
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
      label: `${selectedTx.kind === "entry" ? "Entry" : "Exit"} ${selectedTx.n} · ${fmtPriceLike(adjPrice, position.currency, 4)}${adjusted ? " (split-adj.)" : ""}`,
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

  // How far back to fetch: enough trailing history from today to reach past
  // this position's own open date plus the MA200 warm-up, not just a fixed
  // recent window -- a trade from months or years ago still needs its own
  // entry to be inside the fetched range. Falls back to the default window
  // for a carry-in position, whose true open date is unknown.
  const lookbackDays = $derived.by(() => {
    if (!position.open_date) return 270;
    const daysSinceOpen = Math.ceil((Date.now() - new Date(position.open_date).getTime()) / 86_400_000);
    return Math.min(MAX_LOOKBACK_DAYS, daysSinceOpen + MA200_WARMUP_DAYS);
  });

  // Entry/exit fills plotted on the chart, colored the same as the
  // transaction list's own buy/sell sides.
  // Built from a string key so a positions poll that changes nothing hands
  // the chart the same array, rather than a fresh one it would re-apply.
  const tradeMarkersKey = $derived(
    JSON.stringify(
      txRows.map(({ kind, leg, n }) => {
        const isSell = sideClass(leg.buy_sell) === "sell";
        return {
          time: leg.trade_date,
          label: `${kind === "entry" ? "E" : "X"}${n}`,
          color: isSell ? "#ef4444" : "#5b6cff",
          shape: isSell ? ("arrowDown" as const) : ("arrowUp" as const),
          position: isSell ? ("aboveBar" as const) : ("belowBar" as const),
        };
      }),
    ),
  );
  const tradeMarkers = $derived(
    JSON.parse(tradeMarkersKey) as {
      time: string;
      label: string;
      color: string;
      shape: "arrowUp" | "arrowDown";
      position: "aboveBar" | "belowBar";
    }[],
  );

  // Default view: the trade's own entry-to-exit span (or to today, while
  // still open), padded a few weeks on each side for context -- not
  // whatever's most recent, which for an old, closed trade would show
  // nothing but flat, unrelated price action. A trade held only a couple of
  // weeks would otherwise pad out to a barely-wider window, stretching a
  // handful of candles across the whole panel with no room for the MAs to
  // show a trend -- so the window is widened, centered on the trade's own
  // midpoint, to a floor of MIN_FOCUS_DAYS when the padded span comes in
  // under that.
  const FOCUS_PADDING_DAYS = 20;
  const MIN_FOCUS_DAYS = 120;
  const DAY_MS = 86_400_000;
  const focusRangeKey = $derived.by(() => {
    const dates = [...position.entry_legs, ...position.exit_legs].map((l) => l.trade_date);
    if (!dates.length) return undefined;
    const openMs = new Date(dates.reduce((a, b) => (a < b ? a : b))).getTime();
    const closeMs = position.is_open
      ? Date.now()
      : new Date(dates.reduce((a, b) => (a > b ? a : b))).getTime();

    let fromMs = openMs - FOCUS_PADDING_DAYS * DAY_MS;
    let toMs = closeMs + FOCUS_PADDING_DAYS * DAY_MS;

    const minSpanMs = MIN_FOCUS_DAYS * DAY_MS;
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
  // Same string-key trick as tradeMarkers: the chart re-applies its default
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
  let syncedRange = $state<{ from: string; to: string; seq: number } | null>(null);
  function reportRange(r: { from: string; to: string } | null): number {
    if (!r) return rangeSeq;
    rangeSeq += 1;
    syncedRange = { ...r, seq: rangeSeq };
    return rangeSeq;
  }

  // QQQ's own change across the same focusRange the daily chart opens on --
  // not a fixed 1Y/YTD tile, so it reads as "how did the index do while
  // this trade was open" rather than an unrelated headline figure.
  const qqqWindowChange = $derived.by(() => {
    if (!focusRange || qqqBars.length < 2) return null;
    const inWindow = qqqBars.filter((b) => b.time >= focusRange.from && b.time <= focusRange.to);
    if (inWindow.length < 2) return null;
    const first = inWindow[0].close;
    const last = inWindow[inWindow.length - 1].close;
    if (first === 0) return null;
    return ((last - first) / first) * 100;
  });

  /** Trading-day lookback, not calendar days -- 21/63/126/252 approximate a
   *  month/quarter/half-year/year of sessions. Close enough for a summary
   *  tile; not meant to match any vendor's own period math exactly. */
  function pctChangeAt(bars: OHLCVBar[], tradingDaysBack: number): number | null {
    if (bars.length < 2) return null;
    const lastIdx = bars.length - 1;
    const idx = lastIdx - tradingDaysBack;
    if (idx < 0) return null;
    const base = bars[idx].close;
    if (base === 0) return null;
    return ((bars[lastIdx].close - base) / base) * 100;
  }
  function pctChangeYTD(bars: OHLCVBar[]): number | null {
    if (bars.length < 2) return null;
    const lastYear = bars[bars.length - 1].time.slice(0, 4);
    const idx = bars.findIndex((b) => b.time.slice(0, 4) === lastYear);
    if (idx < 0) return null;
    const base = bars[idx].close;
    if (base === 0) return null;
    return ((bars[bars.length - 1].close - base) / base) * 100;
  }
  const periodReturns = $derived.by(() => {
    const bars = marketData?.bars ?? [];
    return [
      { key: "1D", value: pctChangeAt(bars, 1) },
      { key: "5D", value: pctChangeAt(bars, 5) },
      { key: "1M", value: pctChangeAt(bars, 21) },
      { key: "3M", value: pctChangeAt(bars, 63) },
      { key: "6M", value: pctChangeAt(bars, 126) },
      { key: "1Y", value: pctChangeAt(bars, 252) },
      { key: "YTD", value: pctChangeYTD(bars) },
    ];
  });
  const headlineReturn = $derived(periodReturns.find((p) => p.key === "3M") ?? periodReturns[0]);

  /** The QQQ chart only shows alongside a symbol chart that loaded. */
  const showIndex = $derived(!!marketData?.ok && qqqBars.length > 0);
</script>

{#snippet stats()}
  <div class="stats">
    <div class="stat-grid">
      <div class="stat">
        <div class="lbl">Open</div>
        <div class="val full-date">{position.open_date ? fmtFullDate(position.open_date) : EM_DASH}</div>
      </div>
      <div class="stat">
        <div class="lbl">Time</div>
        <div class="val">{position.open_time || EM_DASH}</div>
      </div>
      <div class="stat">
        <div class="lbl">Entry Price</div>
        <div class="val">
          {position.entry_price !== null ? fmtPriceLike(num(position.entry_price), position.currency, 4) : EM_DASH}
        </div>
      </div>
      <div class="stat">
        <div class="lbl">Qty</div>
        <div class="val">{fmtQty(num(position.quantity))}</div>
      </div>
      <div class="stat">
        <div class="lbl">Exit Date</div>
        <div class="val full-date">{position.exit_date ? fmtFullDate(position.exit_date) : EM_DASH}</div>
      </div>
      <div class="stat">
        <div class="lbl">Exits #</div>
        <div class="val">{position.exit_count || EM_DASH}</div>
      </div>
      <div class="stat">
        <div class="lbl">Amount</div>
        <div class="val">{entryAmount !== null ? fmtPriceLike(entryAmount, position.currency, 2) : EM_DASH}</div>
      </div>
      <div class="stat">
        <div class="lbl">Comm.</div>
        <div class="val">
          {num(position.commission) !== 0 ? fmtPriceLike(Math.abs(num(position.commission)), position.currency, 2) : EM_DASH}
        </div>
      </div>
    </div>
  </div>
{/snippet}

{#snippet transactions()}
  <div class="tx-hd">Transactions · newest first</div>
  <div class="tx-list">
    {#each txRows as { kind, leg, n } (kind + n)}
      {@const legAmount = grossAmount(leg.price, leg.quantity, leg.buy_sell)}
      <div
        id={txRowId(kind, n)}
        class="tx-row"
        class:selected={selectedTx?.kind === kind && selectedTx?.n === n}
        onclick={() => toggleSelectedTx(kind, n)}
      >
        <div class="tx-left">
          <span class="tx-label">{kind === "entry" ? "Entry" : "Exit"} {n}</span>
          <span class="side {sideClass(leg.buy_sell)}">{sideLabel(leg.buy_sell)}</span>
          {#if leg.fill_count > 1}<span class="fills">×{leg.fill_count} fills</span>{/if}
        </div>
        <div class="tx-right">
          <div class="tx-meta">{fmtFullDate(leg.trade_date)}, {leg.trade_time || EM_DASH}</div>
          <div class="tx-px">
            {fmtQty(num(leg.quantity))} @ {leg.price !== null ? fmtPriceLike(num(leg.price), position.currency, 4) : EM_DASH}
            {#if legAmount !== null}
              <span class="tx-amount">{fmtPriceLike(legAmount, position.currency, 2)}</span>
            {/if}
            {#if kind === "exit"}
              <span class="tx-pnl {toneOf(num(leg.realized_pnl))}">{fmtMoney(num(leg.realized_pnl), position.currency)}</span>
            {:else}
              <span class="tx-pnl dash">{EM_DASH}</span>
            {/if}
          </div>
        </div>
      </div>
    {/each}
  </div>
{/snippet}

{#snippet indexChart()}
    <div class="idx-toolbar">
      <div class="idx-id">
        <span class="idx-ticker">QQQ</span>
        <span class="idx-name">Nasdaq 100</span>
      </div>
      <div class="idx-chg-wrap">
        <div class="idx-chg {qqqWindowChange !== null ? toneOf(qqqWindowChange) : ''}">
          {qqqWindowChange !== null ? `${qqqWindowChange >= 0 ? "+" : ""}${qqqWindowChange.toFixed(1)}%` : EM_DASH}
        </div>
        <div class="idx-sub">over this window</div>
      </div>
    </div>
    <SymbolChart
      history={qqqBars}
      height={130}
      regimeBands
      apsPane={false}
      extendedAlerts={false}
      showTimeAxis={false}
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
      <span class="chart-title">1D</span>
      <span class="chart-sub">Daily Chart</span>
    </div>
    {#if marketData?.ok}
      <div class="chart-headline">
        <div class="chart-headline-val {toneOf(headlineReturn.value ?? 0)}">
          {headlineReturn.value !== null
            ? `${headlineReturn.value >= 0 ? "+" : ""}${headlineReturn.value.toFixed(2)}%`
            : EM_DASH}
        </div>
        <div class="chart-headline-sub">{headlineReturn.key}</div>
      </div>
    {/if}
  </div>

  {#if marketDataLoading}
    <SkeletonCard height={280} rows={0} />
  {:else if marketData?.ok}
    <SymbolChart
      history={marketData.bars}
      height={280}
      {tradeMarkers}
      {focusRange}
      {selectedMarker}
      focusDate={selectedTradeDate}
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

<!-- The page leads with QQQ for context above the position's own chart;
     the panel leads with the position's own daily chart, QQQ under it. -->
{#snippet charts()}
  {#if layout === "panel"}
    {@render dailyChart()}
    {#if showIndex}
      <div class="divider"></div>
      {@render indexChart()}
    {/if}
  {:else}
    {#if showIndex}
      {@render indexChart()}
      <div class="divider"></div>
    {/if}
    {@render dailyChart()}
  {/if}
{/snippet}

{#if layout === "page"}
  <div class="layout">
    <div class="panel">
      {@render stats()}
      {@render transactions()}
    </div>
    <div class="panel">
      {@render charts()}
    </div>
  </div>
{:else}
  <div class="stack">
    <div class="panel wide-stats">{@render stats()}</div>
    <div class="panel">{@render charts()}</div>
    <div class="panel">{@render transactions()}</div>
  </div>
{/if}

<style>
  .layout {
    display: grid;
    grid-template-columns: 380px 1fr;
    gap: 18px;
    align-items: start;
  }
  @media (max-width: 900px) {
    .layout {
      grid-template-columns: 1fr;
    }
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .panel {
    background: var(--surface);
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
    overflow: hidden;
  }

  .stats {
    padding: 16px 18px;
    border-bottom: 1px solid var(--border-05);
  }
  .wide-stats .stats {
    border-bottom: none;
  }
  .stat-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px 16px;
  }
  /* The panel has the width for all eight stats in two rows. */
  .wide-stats .stat-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  @media (max-width: 560px) {
    .wide-stats .stat-grid {
      grid-template-columns: 1fr 1fr;
    }
  }
  .stat .lbl {
    font-size: var(--text-2xs);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim-45);
    margin-bottom: 2px;
  }
  .stat .val {
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
  }
  .stat .val.full-date {
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--dim-70);
  }

  .tx-hd {
    padding: 12px 18px 8px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .tx-list {
    display: flex;
    flex-direction: column;
  }
  .tx-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 18px;
    border-top: 1px solid var(--border-05);
    font-size: var(--text-xs);
    cursor: pointer;
  }
  .tx-row:hover {
    background: var(--surface-02);
  }
  .tx-row.selected {
    background: var(--accent-bg);
  }
  .tx-left {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .tx-label {
    color: var(--dim-45);
    font-weight: var(--weight-semibold);
    white-space: nowrap;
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
  .fills {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--accent);
  }
  .tx-right {
    text-align: right;
    flex: none;
  }
  .tx-px {
    font-variant-numeric: tabular-nums;
    color: var(--dim-70);
    font-size: var(--text-2xs);
  }
  .tx-amount {
    margin-left: 6px;
    color: var(--dim-45);
  }
  .tx-pnl {
    margin-left: 8px;
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
  }
  .tx-pnl.pos {
    color: var(--up);
  }
  .tx-pnl.neg {
    color: var(--dn);
  }
  .tx-pnl.dash {
    color: var(--dim-35);
    font-weight: var(--weight-medium);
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
  .divider {
    height: 1px;
    margin: 0 18px;
    background: var(--border-05);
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
