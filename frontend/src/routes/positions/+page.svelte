<script lang="ts">
  import { onMount } from "svelte";
  import { browser } from "$app/environment";
  import { goto, afterNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import SegToggle from "$lib/components/SegToggle.svelte";
  import SymbolFilter from "$lib/components/SymbolFilter.svelte";
  import AdvancedFilters from "$lib/components/AdvancedFilters.svelte";
  import IndexBenchmark from "$lib/components/IndexBenchmark.svelte";
  import StreakFlow, { type StreakRun } from "$lib/components/StreakFlow.svelte";
  import PositionsTable, { groupPositionsByDay } from "$lib/components/PositionsTable.svelte";
  import PositionSidePanel from "$lib/components/PositionSidePanel.svelte";
  import SkeletonCard from "$lib/components/SkeletonCard.svelte";
  import AlertBar from "$lib/components/AlertBar.svelte";
  import PeriodPicker from "$lib/components/PeriodPicker.svelte";
  import { fmtMoney, num, toneOf } from "$lib/format";
  import { api, findPositionByParams, positionDetailParams, type OHLCVBar, type Position } from "$lib/api";
  import {
    positions,
    positionsLoading,
    positionsError,
    refreshPositions,
    period,
    setPeriod,
    posFilter,
    posSymbols,
    posCarryInOnly,
    posGroupBy,
    posSide,
    posDateFrom,
    posDateTo,
    posAssetCategories,
    posStreakIncludePartial,
    posStreakLossLines,
    posAbv50,
    posAbv200,
    posAbv50Not,
    posAbv200Not,
    ANY_BREADTH,
    breadthRange,
    breadthMatches,
    breadthParam,
    parseBreadthParam,
    isAnyBreadth,
    type BreadthRange,
    posChangeRules,
    NEW_CHANGE_RULE,
    changeRules,
    changeMatches,
    changeParam,
    parseChangeParam,
    isChangeRuleOn,
    type PosFilter,
    type PosGroupBy,
  } from "$lib/stores";
  import { breadthLookups, BREADTH_MAS } from "$lib/breadth";
  import { changeKey, ensurePriceChanges, priceChanges } from "$lib/priceChange";

  const POLL_MS = 30_000;

  // QQQ above the streak chart, following this page's own date filter. The
  // fetch window has to reach back past the earliest position this page
  // can show -- plus a year-ish of warmup for the 200-day average -- the
  // same reasoning as Positions Overview's own QQQ panel, so an old filter
  // doesn't land on an empty chart.
  const IDX_LOOKBACK_MIN_DAYS = 765;
  let qqqBars = $state<OHLCVBar[]>([]);
  let qqqLookbackDays = $state(IDX_LOOKBACK_MIN_DAYS);

  const earliestPositionDate = $derived.by((): string | null => {
    let min: string | null = null;
    for (const p of $positions?.positions ?? []) {
      for (const d of [p.open_date, p.exit_date]) {
        if (d && (min === null || d < min)) min = d;
      }
    }
    return min;
  });

  // A custom From/To wins; otherwise the selected year; otherwise
  // everything from the first position on.
  const qqqRange = $derived.by(() => {
    if ($posDateFrom || $posDateTo) return { from: $posDateFrom, to: $posDateTo };
    if (/^\d{4}$/.test($period)) return { from: `${$period}-01-01`, to: `${$period}-12-31` };
    return { from: earliestPositionDate, to: null };
  });

  $effect(() => {
    const start = $posDateFrom && (!earliestPositionDate || $posDateFrom < earliestPositionDate)
      ? $posDateFrom
      : earliestPositionDate;
    if (!start) return;
    const daysSince = Math.ceil((Date.now() - new Date(start).getTime()) / 86_400_000);
    const needed = daysSince + 400;
    if (needed > qqqLookbackDays) qqqLookbackDays = Math.min(needed, 3650);
  });

  let qqqFetchId = 0;
  $effect(() => {
    const lookback = qqqLookbackDays;
    const id = ++qqqFetchId;
    api
      .marketDataOhlcv("QQQ", lookback)
      .then((r) => {
        if (id === qqqFetchId && r.ok) qqqBars = r.bars;
      })
      .catch(() => {});
  });
  let refreshing = $state(false);

  // Every field a URL can seed onto this page's filters, applied on top of
  // whatever's already there -- absent or invalid leaves a store at
  // whatever persisted() already restored from localStorage.
  function applyFiltersFromUrl(qs: URLSearchParams) {
    const year = qs.get("year");
    if (year && /^(all|\d{4})$/.test(year)) setPeriod(year);

    const filter = qs.get("filter");
    if (filter === "all" || filter === "open" || filter === "closed") posFilter.set(filter);

    const symbols = qs.get("symbols");
    if (symbols) posSymbols.set(symbols.split(",").filter(Boolean));

    if (qs.get("carryIn") === "1") posCarryInOnly.set(true);

    const groupBy = qs.get("groupBy");
    if (groupBy === "exit" || groupBy === "entry") posGroupBy.set(groupBy);

    const side = qs.get("side");
    if (side === "all" || side === "long" || side === "short") posSide.set(side);

    const dateFrom = qs.get("dateFrom");
    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) posDateFrom.set(dateFrom);

    const dateTo = qs.get("dateTo");
    if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) posDateTo.set(dateTo);

    const partials = qs.get("partials");
    if (partials === "0" || partials === "1") posStreakIncludePartial.set(partials === "1");

    const assetCat = qs.get("assetCat");
    if (assetCat) posAssetCategories.set(assetCat.split(",").filter(Boolean));

    // "20-40": ABV/50 (or ABV/200) at entry between 20% and 40%; "!20-40"
    // outside it.
    for (const ma of [50, 200] as const) {
      const f = parseBreadthParam(qs.get(`abv${ma}`));
      if (f) setPosBreadth(ma, f.range, f.not);
    }

    // "63:gte:30,5:lt:5": the stock rose 30%+ over the 63 trading days
    // before entry, and under 5% over the last 5.
    const chg = parseChangeParam(qs.get("chg"));
    if (chg.length) posChangeRules.set(chg);
  }

  function resetAllFilters() {
    setPeriod("all");
    posFilter.set("all");
    posSymbols.set([]);
    posCarryInOnly.set(false);
    posGroupBy.set("exit");
    posSide.set("all");
    posDateFrom.set(null);
    posDateTo.set(null);
    posAssetCategories.set([]);
    posStreakIncludePartial.set(true);
    setPosBreadth(50, ANY_BREADTH, false);
    setPosBreadth(200, ANY_BREADTH, false);
    posChangeRules.set([]);
  }

  function setPosBreadth(ma: 50 | 200, r: BreadthRange, not: boolean) {
    (ma === 50 ? posAbv50 : posAbv200).set(r);
    (ma === 50 ? posAbv50Not : posAbv200Not).set(not);
  }

  // Seed filters from the URL once, on load. The sync effect below never
  // reads the URL back, so this can't loop with it.
  if (browser) {
    const qs = page.url.searchParams;
    if (qs.get("reset") === "1") resetAllFilters();
    applyFiltersFromUrl(qs);
  }

  // The block above only runs once, when this component is first created --
  // but the top-nav link into this page (which carries `reset=1` to land on
  // a clean view regardless of whatever filters were left set) is a link to
  // this same route, so clicking it while already on /positions is a
  // same-route navigation that SvelteKit serves by reusing this exact
  // component instance rather than remounting it. afterNavigate fires on
  // every navigation that lands here, mount included, so it catches that
  // case too -- gated on `reset` so it's a no-op for the sync effect's own
  // goto() calls below, which never set it.
  afterNavigate(({ to }) => {
    const qs = to?.url.searchParams;
    if (qs?.get("reset") === "1") {
      resetAllFilters();
      applyFiltersFromUrl(qs);
    }
  });

  // A date range outside the active year can never match a position --
  // same fix as the Transactions page's own txMonths/period reconciliation
  // used to apply to months here too, before "which dates" collapsed onto
  // this one range instead of two overlapping filters. Runs once more
  // after its own .set() calls with nothing left to change, so it settles
  // rather than looping.
  $effect(() => {
    if ($period === "all") return;
    const yearStart = `${$period}-01-01`;
    const yearEnd = `${$period}-12-31`;
    // Entirely outside the new year -- nothing left to clip to, so clear
    // both ends rather than collapse them onto one meaningless boundary.
    if (($posDateTo && $posDateTo < yearStart) || ($posDateFrom && $posDateFrom > yearEnd)) {
      if ($posDateFrom !== null) posDateFrom.set(null);
      if ($posDateTo !== null) posDateTo.set(null);
    } else {
      if ($posDateFrom && $posDateFrom < yearStart) posDateFrom.set(yearStart);
      if ($posDateTo && $posDateTo > yearEnd) posDateTo.set(yearEnd);
    }
  });

  // Keep the URL in sync with the filters, one-way (store -> URL). Only
  // reads the filter stores, never page.url, so it can't feed back into
  // itself via goto()'s own URL update.
  $effect(() => {
    const parts: string[] = [];
    if ($period !== "all") parts.push(`year=${$period}`);
    if ($posFilter !== "all") parts.push(`filter=${$posFilter}`);
    if ($posSymbols.length > 0) parts.push(`symbols=${$posSymbols.join(",")}`);
    if ($posCarryInOnly) parts.push("carryIn=1");
    if ($posGroupBy !== "exit") parts.push(`groupBy=${$posGroupBy}`);
    if ($posSide !== "all") parts.push(`side=${$posSide}`);
    if ($posDateFrom) parts.push(`dateFrom=${$posDateFrom}`);
    if ($posDateTo) parts.push(`dateTo=${$posDateTo}`);
    if ($posAssetCategories.length > 0) parts.push(`assetCat=${$posAssetCategories.join(",")}`);
    if (!$posStreakIncludePartial) parts.push("partials=0");
    if (!isAnyBreadth(abv50Range)) parts.push(`abv50=${breadthParam(abv50Range, $posAbv50Not)}`);
    if (!isAnyBreadth(abv200Range)) parts.push(`abv200=${breadthParam(abv200Range, $posAbv200Not)}`);
    const chg = changeParam(changeRuleList);
    if (chg) parts.push(`chg=${chg}`);

    const qs = parts.join("&");
    goto(qs ? `/positions?${qs}` : "/positions", {
      replaceState: true,
      noScroll: true,
      keepFocus: true,
    });
  });

  const FILTERS = [
    { label: "All", value: "all" },
    { label: "Open only", value: "open" },
    { label: "Closed only", value: "closed" },
  ];

  const GROUP_BY = [
    { label: "Exit date", value: "exit" },
    { label: "Entry date", value: "entry" },
  ];

  // Every position shares the account's currency in practice; a genuinely
  // multi-currency statement is flagged by the backend's currency_warning
  // elsewhere (Overview / Transactions).
  const currency = $derived($positions?.positions[0]?.currency ?? "USD");

  const symbolCounts = $derived.by(() => {
    const m = new Map<string, number>();
    for (const p of $positions?.positions ?? []) m.set(p.symbol, (m.get(p.symbol) ?? 0) + 1);
    return m;
  });

  const carryInCount = $derived(($positions?.positions ?? []).filter((p) => p.is_carry_in).length);

  const categoryCounts = $derived.by(() => {
    const m = new Map<string, number>();
    for (const p of $positions?.positions ?? []) m.set(p.asset_category, (m.get(p.asset_category) ?? 0) + 1);
    return m;
  });

  // Keyed off whichever date posGroupBy currently keys the table's day bands
  // off -- a position without that date (a still-open position under "exit",
  // a carry-in under "entry") has no month to count toward.
  function groupDate(p: Position): string | null {
    return $posGroupBy === "exit" ? p.exit_date : p.open_date;
  }

  // Keeps a manually-picked date inside whichever year is currently
  // selected -- the reconciling $effect above only reacts to $period
  // itself changing, so a date typed in while a specific year is already
  // active needs this instead to land inside it right away.
  function clipToPeriod(d: string | null): string | null {
    if (!d || $period === "all") return d;
    const yearStart = `${$period}-01-01`;
    const yearEnd = `${$period}-12-31`;
    if (d < yearStart) return yearStart;
    if (d > yearEnd) return yearEnd;
    return d;
  }

  // Breadth at entry: a range only filters once the series has loaded --
  // until then (or with no shared close data at all) it can't be judged,
  // and hiding every position would be worse than ignoring it.
  const abv50Range = $derived(breadthRange($posAbv50));
  const abv200Range = $derived(breadthRange($posAbv200));
  const breadthActive = $derived($breadthLookups.ok && !(isAnyBreadth(abv50Range) && isAnyBreadth(abv200Range)));
  /** [ABV/50, ABV/200] at the close before a position's entry. */
  function breadthAtEntry(p: Position): [number | null, number | null] {
    return p.open_date ? [$breadthLookups.at50(p.open_date), $breadthLookups.at200(p.open_date)] : [null, null];
  }

  /** Everything but the breadth filter -- what its bars and counts show. */
  const beforeBreadth = $derived.by(() => {
    const all = $positions?.positions ?? [];
    const byStatus = all.filter((p) => {
      if ($posFilter === "open") return p.is_open;
      if ($posFilter === "closed") return !p.is_open;
      return true;
    });
    const bySymbol = $posSymbols.length
      ? byStatus.filter((p) => $posSymbols.includes(p.symbol))
      : byStatus;
    const byDateRange =
      $posDateFrom || $posDateTo
        ? bySymbol.filter((p) => {
            const d = groupDate(p);
            if (d === null) return false;
            if ($posDateFrom && d < $posDateFrom) return false;
            if ($posDateTo && d > $posDateTo) return false;
            return true;
          })
        : bySymbol;
    const bySide = $posSide === "all" ? byDateRange : byDateRange.filter((p) => p.direction === $posSide);
    const byCategory = $posAssetCategories.length
      ? bySide.filter((p) => $posAssetCategories.includes(p.asset_category))
      : bySide;
    return $posCarryInOnly ? byCategory.filter((p) => p.is_carry_in) : byCategory;
  });
  const breadthAll = $derived($breadthLookups.ok ? beforeBreadth.map(breadthAtEntry) : []);
  const breadthPass = $derived(
    beforeBreadth.map(
      (_, i) =>
        !breadthActive ||
        (breadthMatches(breadthAll[i][0], abv50Range, $posAbv50Not) &&
          breadthMatches(breadthAll[i][1], abv200Range, $posAbv200Not)),
    ),
  );

  // Price change before entry: every rule must hold. A rule's readings are
  // fetched per day count; until a position's reading has arrived it isn't
  // judged (undefined passes), while null -- no close history -- fails any
  // rule that's set.
  const changeRuleList = $derived(changeRules($posChangeRules));
  /** The rules the popover shows -- an empty list shows one blank rule. */
  const shownChangeRules = $derived(changeRuleList.length ? changeRuleList : [NEW_CHANGE_RULE]);
  $effect(() => {
    const items = ($positions?.positions ?? []).flatMap((p) =>
      p.open_date ? [{ symbol: p.symbol, date: p.open_date }] : [],
    );
    if (items.length) ensurePriceChanges(shownChangeRules.map((r) => r.days), items);
  });
  const changeAll = $derived(
    beforeBreadth.map((p) =>
      shownChangeRules.map((r) =>
        p.open_date ? $priceChanges.tables.get(r.days)?.get(changeKey(p.symbol, p.open_date)) : null,
      ),
    ),
  );
  const changePass = $derived(
    changeAll.map((vs) =>
      shownChangeRules.map((r, k) => !isChangeRuleOn(r) || vs[k] === undefined || changeMatches(vs[k], r)),
    ),
  );
  /** Every rule but `skip` holds (-1: every rule). */
  const rulesHold = (i: number, skip = -1) => changePass[i].every((ok, k) => k === skip || ok);

  // Each section's bars show what the other filters leave: breadth's skip
  // the breadth filter, each change rule's skip that rule.
  const breadthValues = $derived(breadthAll.filter((_, i) => rulesHold(i)));
  const changeValues = $derived(
    shownChangeRules.map((_, k) =>
      changeAll.flatMap((vs, i) => (breadthPass[i] && rulesHold(i, k) ? [vs[k]] : [])),
    ),
  );
  const filtered = $derived(beforeBreadth.filter((_, i) => breadthPass[i] && rulesHold(i)));

  const total = $derived(
    filtered.reduce((sum, p) => sum + (p.realized_pnl === null ? 0 : num(p.realized_pnl)), 0),
  );

  // Consecutive-outcome runs across whatever's currently filtered (Symbol,
  // Side, Date range, Category, Carry-in -- posFilter too, so "Open only"
  // shows only partials, or nothing with partials turned off), walked in
  // the same chronological order (and same same-day tiebreak) as
  // buildStreaks on the Positions Overview page's Monthly panel -- except
  // every run becomes its own bar here instead of only the month's biggest
  // surviving. A flat ($0) position breaks a streak without starting a new
  // one. A partially-closed position (still open, but with exits already
  // realized) counts by the P&L it has realized so far when includePartial
  // is on; a fully open one has none yet and never counts.
  function isPartial(p: Position): boolean {
    return p.is_open && p.exit_count > 0 && p.realized_pnl !== null;
  }

  function buildStreakRuns(all: Position[], groupBy: PosGroupBy, includePartial: boolean): StreakRun[] {
    const dateOf = groupBy === "exit" ? (p: Position) => p.exit_date : (p: Position) => p.open_date;
    const timeOf =
      groupBy === "exit"
        ? (p: Position) => p.exit_legs[p.exit_legs.length - 1]?.trade_time ?? ""
        : (p: Position) => p.open_time;

    const dated = all
      .filter((p) => p.realized_pnl !== null && (!p.is_open || (includePartial && isPartial(p))))
      .map((p) => ({ date: dateOf(p), time: timeOf(p), pnl: num(p.realized_pnl), partial: p.is_open ? p.symbol : null }))
      .filter((x) => x.date !== null && x.pnl !== 0)
      .sort((a, b) => {
        if (a.date !== b.date) return a.date! < b.date! ? -1 : 1;
        return a.time < b.time ? -1 : a.time > b.time ? 1 : 0;
      });

    const runs: StreakRun[] = [];
    for (const { date, pnl, partial } of dated) {
      const outcome = pnl > 0 ? "win" : "loss";
      const last = runs[runs.length - 1];
      if (last && last.outcome === outcome) {
        last.length += 1;
        last.end = date!;
        last.total += pnl;
        if (partial) last.partials.push(partial);
      } else {
        runs.push({ outcome, length: 1, start: date!, end: date!, total: pnl, partials: partial ? [partial] : [] });
      }
    }
    return runs;
  }

  /** Partials in the current view the toggle would count -- what the
   *  toggle's own label reports, so it's visible even while it's off. */
  const partialCount = $derived(
    filtered.filter((p) => isPartial(p) && (($posGroupBy === "exit" ? p.exit_date : p.open_date) !== null) && num(p.realized_pnl) !== 0).length,
  );

  const streakRuns = $derived(buildStreakRuns(filtered, $posGroupBy, $posStreakIncludePartial));

  // Side panel: which position it shows, by its detail-page key rather than
  // the object itself -- positions are replaced on every poll, and a key
  // survives that, plus filter and grouping changes.
  let panelKey = $state<string | null>(null);
  const keyOf = (p: Position) => positionDetailParams(p).toString();
  // The table's own on-screen order, so previous/next walk the rows exactly
  // as they're shown.
  const tableOrder = $derived(groupPositionsByDay(filtered, $posGroupBy).flatMap((g) => g.rows.map((r) => r.p)));
  const panelIndex = $derived(panelKey === null ? -1 : tableOrder.findIndex((p) => keyOf(p) === panelKey));
  // Still shown after a filter change hides its row -- it just drops out of
  // previous/next until it's back in the list.
  const panelPosition = $derived.by((): Position | null => {
    if (panelKey === null) return null;
    if (panelIndex >= 0) return tableOrder[panelIndex];
    return $positions ? (findPositionByParams($positions.positions, new URLSearchParams(panelKey)) ?? null) : null;
  });
  // Gone from the data entirely (e.g. a different period loaded) -- nothing
  // left to show.
  $effect(() => {
    if (panelKey !== null && $positions && !panelPosition) panelKey = null;
  });
  function stepPanel(delta: 1 | -1) {
    const next = tableOrder[panelIndex + delta];
    if (panelIndex >= 0 && next) panelKey = keyOf(next);
  }

  async function handleRefresh() {
    refreshing = true;
    try {
      await refreshPositions();
    } finally {
      refreshing = false;
    }
  }

  onMount(() => {
    refreshPositions();
    const id = setInterval(() => refreshPositions(), POLL_MS);
    return () => clearInterval(id);
  });
</script>

<svelte:head><title>Positions · IBKR Realized P&L</title></svelte:head>

<div class="page">
  <PageHeader
    eyebrow="Round-trip P&amp;L · Flex statement"
    title="Positions"
    sticky
    onRefresh={handleRefresh}
    {refreshing}
  >
    {#snippet right()}
      {#if $positions}
        <span class="total {toneOf(total)}">{fmtMoney(total, currency)}</span>
      {/if}
      <PeriodPicker />
      <SegToggle
        options={FILTERS}
        active={$posFilter}
        onChange={(v) => posFilter.set(v as PosFilter)}
      />
    {/snippet}
  </PageHeader>

  <AlertBar messages={[$positionsError, $positions?.flex_error]} />

  {#if $positions}
    <div class="toolbar">
      <div class="toolbar-left">
        <SymbolFilter
          counts={symbolCounts}
          active={$posSymbols}
          onChange={(next) => posSymbols.set(next)}
        />
      </div>
      <div class="toolbar-right">
        <AdvancedFilters
          dateFrom={$posDateFrom}
          dateTo={$posDateTo}
          onDateChange={(from, to) => {
            posDateFrom.set(clipToPeriod(from));
            posDateTo.set(clipToPeriod(to));
          }}
          side={$posSide}
          onSideChange={(v) => posSide.set(v)}
          categories={categoryCounts}
          activeCategories={$posAssetCategories}
          onCategoriesChange={(next) => posAssetCategories.set(next)}
          matchCount={filtered.length}
          breadth={$breadthLookups.ok
            ? {
                values: breadthValues,
                abv50: abv50Range,
                abv200: abv200Range,
                not50: $posAbv50Not,
                not200: $posAbv200Not,
                onChange: setPosBreadth,
              }
            : undefined}
          priceChange={{
            rules: changeRuleList,
            values: changeValues,
            onChange: (next) => posChangeRules.set(next),
            error: $priceChanges.error,
          }}
        />
        {#if carryInCount > 0}
          <button
            class="carry-toggle"
            class:active={$posCarryInOnly}
            onclick={() => posCarryInOnly.update((v) => !v)}
            title="Positions whose opening trade is outside the fetched date range"
          >
            <span class="box"></span>
            Carry-in only
            <span class="count">{carryInCount}</span>
          </button>
        {/if}
        <span class="group-label">Group by</span>
        <SegToggle
          options={GROUP_BY}
          active={$posGroupBy}
          onChange={(v) => posGroupBy.set(v as PosGroupBy)}
        />
      </div>
    </div>
  {/if}

  {#if $positionsLoading && !$positions}
    <SkeletonCard height={480} rows={8} />
  {:else if $positions}
    <IndexBenchmark symbol="QQQ" name="Nasdaq 100" bars={qqqBars} range={qqqRange} breadth={BREADTH_MAS} />
    <div class="gap"></div>
    <StreakFlow
      runs={streakRuns}
      {currency}
      groupBy={$posGroupBy}
      includePartial={$posStreakIncludePartial}
      {partialCount}
      onTogglePartial={(v) => posStreakIncludePartial.set(v)}
      lossLines={$posStreakLossLines}
      onLossLinesChange={(v) => posStreakLossLines.set(v)}
      selectedFrom={$posDateFrom}
      selectedTo={$posDateTo}
      onSelectRun={(from, to) => {
        posDateFrom.set(clipToPeriod(from));
        posDateTo.set(clipToPeriod(to));
      }}
    />
    <div class="gap"></div>
    <PositionsTable
      positions={filtered}
      {currency}
      groupBy={$posGroupBy}
      onOpen={(p) => (panelKey = keyOf(p))}
      selectedKey={panelKey}
    />
  {:else}
    <div class="panel-empty">
      Could not load positions. Check that the backend is running on port 9001.
    </div>
  {/if}
</div>

{#if panelPosition}
  <PositionSidePanel
    position={panelPosition}
    index={panelIndex}
    count={tableOrder.length}
    onClose={() => (panelKey = null)}
    onStep={stepPanel}
  />
{/if}

<style>
  .page {
    padding: var(--page-py) var(--page-px);
    width: 100%;
  }
  .gap {
    height: 24px;
  }
  .total {
    font-size: var(--text-2lg);
    font-weight: var(--weight-semibold);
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
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 14px;
  }
  .toolbar-left {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .toolbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .group-label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  .carry-toggle {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 6px 11px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--dim-70);
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.01em;
    cursor: pointer;
    white-space: nowrap;
  }
  .carry-toggle .box {
    width: 13px;
    height: 13px;
    border: 1.5px solid var(--border-12);
    border-radius: 3px;
    flex: none;
  }
  .carry-toggle .count {
    color: var(--dim-45);
    font-variant-numeric: tabular-nums;
  }
  .carry-toggle.active {
    background: var(--ink);
    color: var(--on-ink);
    border-color: var(--ink);
  }
  .carry-toggle.active .box {
    background: var(--on-ink);
    border-color: var(--on-ink);
    position: relative;
  }
  .carry-toggle.active .box::after {
    content: "";
    position: absolute;
    left: 2.5px;
    top: 1.5px;
    width: 6px;
    height: 3px;
    border-left: 1.5px solid var(--ink);
    border-bottom: 1.5px solid var(--ink);
    transform: rotate(-45deg);
  }
  .carry-toggle.active .count {
    color: rgba(255, 255, 255, 0.6);
  }
  .panel-empty {
    padding: 40px 18px;
    text-align: center;
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
    background: var(--surface);
    color: var(--dim-55);
    font-size: var(--text-sm);
  }
</style>
