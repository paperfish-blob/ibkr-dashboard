<script lang="ts">
  /**
   * Positions Stats: statistics over the positions -- closed only unless the
   * header's All / Open only / Closed only (statsFilter) says otherwise, an
   * open one counted by what it has realized so far -- starting with how
   * big the wins and losses are (ReturnHistogram). The same symbol pills and
   * Filters popover as Positions, with their own stores (statsFilters,
   * statsSymbols), so filtering here never changes the Positions page.
   * Each position is measured in R by default -- its P&L ÷ 1R, the average
   * loss of the positions shown, so the average win lands on the Avg R:R
   * -- or, by the card's switch (statsUnit), as a % of what it cost, or as
   * that % ÷ the stock's ADR% (lib/adr).
   * Under it, NewPerDay: how many positions are opened a day, and how the
   * day's 1st, 2nd, 3rd... do, or days with 1, 2, 3... of them
   * (statsDayView), always by entry day and by the order before filtering
   * (lib/dayOrder).
   * Then AdrRanges and ExtendedRanges: the results by the stock's ADR%
   * before the entry, and by how far it was above its MA 50.
   * Then PhaseMonthly: win rate, P&L and positions per month for each
   * QQQ market phase, the phase either as it looked on the day or as drawn
   * today (statsPhaseView).
   * Group by (statsGroupBy, the page's own, by entry date unless switched)
   * picks the day that counts: the one each position's phase is read on,
   * its month on the phase chart, the Filters popover's date range and the
   * table's day bands.
   * Carry-ins come from the API (statsPositions), by Carry-in only
   * (statsCarryInOnly) and Group by: only them while it's on, none under
   * Entry date, all of them under Exit date (lib/positionFilters
   * carryInModeFor).
   * Clicking a bar in any of them lists its positions in the shared
   * Positions table; picking one lets go of the others.
   */
  import { onMount } from "svelte";
  import { browser } from "$app/environment";
  import { afterNavigate, goto } from "$app/navigation";
  import { page } from "$app/state";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import PeriodPicker from "$lib/components/PeriodPicker.svelte";
  import AlertBar from "$lib/components/AlertBar.svelte";
  import SkeletonCard from "$lib/components/SkeletonCard.svelte";
  import SymbolFilter from "$lib/components/SymbolFilter.svelte";
  import AdvancedFilters from "$lib/components/AdvancedFilters.svelte";
  import FilterChips from "$lib/components/FilterChips.svelte";
  import SegToggle from "$lib/components/SegToggle.svelte";
  import PositionsBrowser from "$lib/components/PositionsBrowser.svelte";
  import CarryInToggle from "$lib/components/CarryInToggle.svelte";
  import ReturnHistogram, { binIsLoss, binLabel, binOf, type ReturnItem } from "$lib/components/ReturnHistogram.svelte";
  import AdrRanges from "$lib/components/AdrRanges.svelte";
  import ExtendedRanges from "$lib/components/ExtendedRanges.svelte";
  import NewPerDay from "$lib/components/NewPerDay.svelte";
  import PhaseMonthly, { inPick, type PhasePick } from "$lib/components/PhaseMonthly.svelte";
  import { ADR_RANGES, adrAtEntry, adrFailed, ensureAdr, splitByAdr } from "$lib/adr";
  import { rangeOf } from "$lib/entryStore";
  import {
    ensureExtended,
    EXTENDED_RANGES,
    extendedAtEntry,
    extendedFailed,
    splitByExtended,
  } from "$lib/extendedAtEntry";
  import { dayPickLabel, dayPlaces, inDayPick, type DayPick } from "$lib/dayOrder";
  import { fmtMonthLong } from "$lib/monthAxis";
  import { MARKET_PHASES, zoneOf } from "$lib/chartBackgrounds";
  import { qqqAtEntry } from "$lib/qqqAtEntry";
  import { fmtMoney, num, toneOf } from "$lib/format";
  import { ensureJournal, journal } from "$lib/journal";
  import { breadthLookups } from "$lib/breadth";
  import { priceChanges } from "$lib/priceChange";
  import { averageLoss, positionReturn } from "$lib/positionReturn";
  import {
    statsPositions,
    statsPositionsLoading,
    statsPositionsError,
    refreshStatsPositions,
    period,
    statsCarryInOnly,
    statsFilter,
    statsFilters,
    statsSymbols,
    statsUnit,
    statsPhaseView,
    statsDayView,
    statsGroupBy,
    type PosFilter,
    type PosGroupBy,
    type StatsDayView,
    type StatsUnit,
  } from "$lib/stores";
  import {
    applyPositionFilters,
    carryInModeFor,
    categoryCounts,
    clearFilters,
    clipToPeriod,
    filterChips,
    filterControls,
    filterValues,
    keepDatesInPeriod,
    loadPriceChanges,
    type FilterChip,
  } from "$lib/positionFilters";

  const POLL_MS = 30_000;
  const FILTERS = [
    { label: "All", value: "all" },
    { label: "Open only", value: "open" },
    { label: "Closed only", value: "closed" },
  ];
  const WHAT: Record<PosFilter, string> = { all: "positions", open: "open positions", closed: "closed positions" };
  const GROUP_BY = [
    { label: "Entry date", value: "entry" },
    { label: "Exit date", value: "exit" },
  ];
  let refreshing = $state(false);

  // The nav link carries reset=1 to land on a clean view, as the other
  // pages' do; the year stays as it is. afterNavigate catches a click while
  // already here, which reuses this component instead of remounting it.
  function handleReset(url: URL) {
    if (url.searchParams.get("reset") !== "1") return;
    clearFilters(statsFilters);
    statsFilter.set("closed");
    statsCarryInOnly.set(false);
    statsSymbols.set([]);
    clearPicks();
    goto("/positions/stats", { replaceState: true, noScroll: true, keepFocus: true });
  }
  let selectedBin = $state<number | null>(null);
  let phasePick = $state<PhasePick | null>(null);
  let dayPick = $state<DayPick | null>(null);
  /** A range of ADR_RANGES. */
  let adrPick = $state<number | null>(null);
  /** A range of EXTENDED_RANGES. */
  let extPick = $state<number | null>(null);
  /** One chart's bar is picked at a time. */
  function clearPicks() {
    selectedBin = phasePick = dayPick = adrPick = extPick = null;
  }
  if (browser) handleReset(page.url);
  afterNavigate(({ to }) => {
    if (to) handleReset(to.url);
  });

  const values = filterValues(statsFilters);
  $effect(() => keepDatesInPeriod(statsFilters, $values, $period));

  // Which carry-ins to ask the API for; a year change, a switch of either,
  // the poll and Refresh each ask again.
  const carryInMode = $derived(carryInModeFor($statsCarryInOnly, $statsGroupBy));
  $effect(() => {
    void $period;
    void refreshStatsPositions(carryInMode);
  });

  const currency = $derived($statsPositions?.positions[0]?.currency ?? "USD");

  // The positions the status switch keeps, less cash (currency conversion)
  // and anything with nothing realized yet -- an open position counts by
  // what it has sold so far. In % of cost a carry-in is left out too, what
  // it cost being unknown, and so is an open one, not finished
  // (lib/positionReturn). R needs only the P&L, so there both count.
  const counted = $derived(
    ($statsPositions?.positions ?? []).filter(
      (p) =>
        p.realized_pnl !== null &&
        p.asset_category !== "CASH" &&
        ($statsFilter === "all" || p.is_open === ($statsFilter === "open")),
    ),
  );
  const pool = $derived($statsUnit === "pct" ? counted.filter((p) => positionReturn(p) !== null) : counted);
  const leftOutOpen = $derived(
    $statsUnit === "pct" ? counted.filter((p) => p.is_open && positionReturn(p) === null).length : 0,
  );
  const leftOut = $derived(counted.length - pool.length - leftOutOpen);
  // In ADR only the histogram leaves out the ones without an ADR%: the
  // other cards still count them.
  $effect(() => ensureAdr(counted));
  $effect(() => ensureExtended(counted));
  const what = $derived(WHAT[$statsFilter]);

  const symbolCounts = $derived.by(() => {
    const m = new Map<string, number>();
    for (const p of pool) m.set(p.symbol, (m.get(p.symbol) ?? 0) + 1);
    return m;
  });
  const poolPositions = $derived(pool.filter((p) => !$statsSymbols.length || $statsSymbols.includes(p.symbol)));

  // The journal, for the popover's tags section; price changes, for its
  // price-change rules.
  void ensureJournal();
  $effect(() => loadPriceChanges(poolPositions, $values.changeRules));
  const outcome = $derived(
    applyPositionFilters(poolPositions, $values, {
      dateOf: (p) => ($statsGroupBy === "entry" ? p.open_date : p.exit_date),
      breadth: $breadthLookups,
      changes: $priceChanges,
      journal: $journal,
      qqq: $qqqAtEntry,
    }),
  );
  const shown = $derived.by(() => {
    const kept = new Set(outcome.filtered);
    return poolPositions.filter((p) => kept.has(p));
  });

  // 1R follows the year and the filters: the average loss of what's shown.
  // The outlines before filtering are measured with the same 1R.
  const oneR = $derived(averageLoss(shown));
  const adrSplit = $derived(splitByAdr(shown, $adrAtEntry, $adrFailed));
  const extSplit = $derived(splitByExtended(shown, $extendedAtEntry, $extendedFailed));
  const openInAdr = $derived($statsUnit === "adr" ? adrSplit.known.filter(({ p }) => p.is_open).length : 0);
  function measure(list: typeof shown): ReturnItem[] {
    if ($statsUnit === "adr")
      return splitByAdr(list, $adrAtEntry, $adrFailed).known.flatMap(({ p, value: adr }) => {
        const ret = positionReturn(p);
        return ret === null ? [] : [{ p, v: ret / adr }];
      });
    if ($statsUnit === "pct") return list.map((p) => ({ p, v: positionReturn(p)! }));
    if (oneR === null) return [];
    return list.map((p) => ({ p, v: num(p.realized_pnl) / oneR }));
  }
  const items = $derived(measure(shown));
  const base = $derived(measure(pool));
  const isFiltered = $derived(outcome.active || $statsSymbols.length > 0);

  const chips = $derived.by((): FilterChip[] => {
    const list = filterChips(statsFilters, $values, $breadthLookups.ok, $journal?.groups);
    if ($statsSymbols.length)
      list.unshift({ key: "symbols", label: $statsSymbols.join(", "), remove: () => statsSymbols.set([]) });
    return list;
  });

  // Each position's place in its day, among every one loaded.
  const places = $derived(dayPlaces($statsPositions?.positions ?? []));

  // The picked bar's positions, newest first as the API sends them.
  const selected = $derived.by(() => {
    if (adrPick !== null)
      return adrSplit.known.filter((x) => rangeOf(ADR_RANGES, x.value) === adrPick).map((x) => x.p);
    if (extPick !== null)
      return extSplit.known.filter((x) => rangeOf(EXTENDED_RANGES, x.value) === extPick).map((x) => x.p);
    if (dayPick) {
      const pick = dayPick;
      return shown.filter((p) => inDayPick(p, pick, places));
    }
    if (phasePick) {
      const pick = phasePick;
      return shown.filter((p) => inPick(p, pick, $statsPhaseView, $statsGroupBy, $qqqAtEntry));
    }
    return selectedBin === null
      ? []
      : items.filter((it) => binOf(it.v, $statsUnit) === selectedBin).map((it) => it.p);
  });
  /** The picked bar's name, for the cards whose chip is plain. */
  const pickLabel = $derived.by(() => {
    if (adrPick !== null) return `ADR% ${ADR_RANGES[adrPick].name.toLowerCase()}`;
    if (extPick !== null) {
      const { lo, name } = EXTENDED_RANGES[extPick];
      return lo < 0 ? name : `Extended ${name}`;
    }
    return dayPick ? dayPickLabel(dayPick) : null;
  });
  const pickZone = $derived(phasePick ? zoneOf(MARKET_PHASES, phasePick.phase ?? undefined) : null);
  function selectBin(bin: number | null) {
    clearPicks();
    selectedBin = bin;
  }
  function selectDay(pick: DayPick | null) {
    clearPicks();
    dayPick = pick;
  }
  function selectAdr(range: number | null) {
    clearPicks();
    adrPick = range;
  }
  function selectExt(range: number | null) {
    clearPicks();
    extPick = range;
  }
  function setDayView(view: StatsDayView) {
    if (view === $statsDayView) return;
    statsDayView.set(view);
    // The bars are different ones in the other view; a month's stay.
    if (dayPick?.by !== "month") dayPick = null;
  }
  function selectPhase(pick: PhasePick | null) {
    clearPicks();
    phasePick = pick;
  }
  function setUnit(unit: StatsUnit) {
    if (unit === $statsUnit) return;
    statsUnit.set(unit);
    // The bars are different ones in the other unit.
    selectedBin = null;
  }
  function setGroupBy(v: string) {
    if (v === $statsGroupBy) return;
    statsGroupBy.set(v as PosGroupBy);
    // A picked month is a different set of positions by the other date.
    phasePick = null;
  }
  const selectedPnl = $derived(selected.reduce((sum, p) => sum + num(p.realized_pnl), 0));

  async function handleRefresh() {
    refreshing = true;
    try {
      await refreshStatsPositions(carryInMode);
    } finally {
      refreshing = false;
    }
  }

  onMount(() => {
    // The first request is the $effect above's.
    const id = setInterval(() => refreshStatsPositions(carryInMode), POLL_MS);
    return () => clearInterval(id);
  });
</script>

<svelte:head><title>Positions Stats · IBKR Realized P&L</title></svelte:head>

<div class="page">
  <PageHeader eyebrow="Round-trip P&amp;L · {what}" title="Positions Stats" sticky onRefresh={handleRefresh} {refreshing}>
    {#snippet right()}
      <PeriodPicker />
      <SegToggle options={FILTERS} active={$statsFilter} onChange={(v) => statsFilter.set(v as PosFilter)} />
    {/snippet}
  </PageHeader>

  <AlertBar messages={[$statsPositionsError, $statsPositions?.flex_error]} />

  {#if $statsPositionsLoading && !$statsPositions}
    <SkeletonCard height={420} rows={6} />
  {:else if $statsPositions}
    <div class="toolbar">
      <SymbolFilter counts={symbolCounts} active={$statsSymbols} onChange={(next) => statsSymbols.set(next)} />
      <div class="toolbar-right">
        <AdvancedFilters
          {...filterControls(statsFilters, $values, outcome, {
            breadthOk: $breadthLookups.ok,
            changeError: $priceChanges.error,
            clip: (d) => clipToPeriod(d, $period),
          })}
          categories={categoryCounts(poolPositions)}
          matchCount={shown.length}
        />
        <CarryInToggle
          active={$statsCarryInOnly}
          count={$statsPositions.carry_in_count}
          groupBy={$statsGroupBy}
          onToggle={() => statsCarryInOnly.update((v) => !v)}
        />
        <span class="group-label">Group by</span>
        <SegToggle options={GROUP_BY} active={$statsGroupBy} onChange={setGroupBy} />
      </div>
    </div>

    <ReturnHistogram
      {items}
      {base}
      unit={$statsUnit}
      onUnit={setUnit}
      {oneR}
      filtered={isFiltered}
      {currency}
      {leftOut}
      leftOutOpen={$statsUnit === "adr" ? openInAdr : leftOutOpen}
      noAdr={adrSplit.none}
      adrWaiting={adrSplit.loading + adrSplit.failed}
      {what}
      selected={selectedBin}
      onSelect={selectBin}
    >
      {#snippet banner()}
        {#if isFiltered}
          <FilterChips {chips} matched={shown.length} total={pool.length} />
        {/if}
      {/snippet}
    </ReturnHistogram>

    <div class="gap"></div>
    <NewPerDay
      positions={shown}
      {places}
      {what}
      view={$statsDayView}
      onView={setDayView}
      filtered={isFiltered}
      {currency}
      selected={dayPick}
      onSelect={selectDay}
    />

    <div class="gap"></div>
    <AdrRanges split={adrSplit} {what} {currency} selected={adrPick} onSelect={selectAdr} />

    <div class="gap"></div>
    <ExtendedRanges split={extSplit} {what} {currency} selected={extPick} onSelect={selectExt} />

    <div class="gap"></div>
    <PhaseMonthly
      positions={shown}
      {what}
      view={$statsPhaseView}
      onView={(v) => statsPhaseView.set(v)}
      groupBy={$statsGroupBy}
      {currency}
      selected={phasePick}
      onSelect={selectPhase}
    />

    <div class="gap"></div>
    {#if pickLabel}
      <div class="picked">
        <span class="chip" style:--ink="var(--accent)">
          <i class="ph"></i>{pickLabel}
          <button class="x" onclick={clearPicks} aria-label="Show every bar">×</button>
        </span>
        <span class="meta">
          {selected.length} position{selected.length === 1 ? "" : "s"} ·
          <span class={toneOf(selectedPnl)}>{fmtMoney(selectedPnl, currency)}</span>
        </span>
      </div>
      <PositionsBrowser positions={selected} all={$statsPositions.positions} {currency} groupBy={$statsGroupBy} showReturn {oneR} />
    {:else if phasePick}
      <div class="picked">
        <span class="chip" style:--ink={pickZone?.ink ?? "var(--dim-55)"}>
          <i class="ph"></i>{pickZone?.label ?? "All phases"} · {fmtMonthLong(phasePick.month)}
          <button class="x" onclick={() => (phasePick = null)} aria-label="Show every month">×</button>
        </span>
        <span class="meta">
          {selected.length} position{selected.length === 1 ? "" : "s"} ·
          <span class={toneOf(selectedPnl)}>{fmtMoney(selectedPnl, currency)}</span>
        </span>
      </div>
      <PositionsBrowser positions={selected} all={$statsPositions.positions} {currency} groupBy={$statsGroupBy} showReturn {oneR} />
    {:else if selectedBin !== null}
      <div class="picked">
        <span class="chip" class:dn={binIsLoss(selectedBin, $statsUnit)}>
          <i></i>{binLabel(selectedBin, $statsUnit)}
          <button class="x" onclick={() => (selectedBin = null)} aria-label="Show every bar">×</button>
        </span>
        <span class="meta">
          {selected.length} position{selected.length === 1 ? "" : "s"} ·
          <span class={toneOf(selectedPnl)}>{fmtMoney(selectedPnl, currency)}</span>
        </span>
      </div>
      <PositionsBrowser positions={selected} all={$statsPositions.positions} {currency} groupBy={$statsGroupBy} showReturn {oneR} />
    {:else}
      <div class="pick-hint">
        Click a bar in any chart to list its positions here, in the same table as the Positions page: day rows, search, and the side
        panel on a ticker.
      </div>
    {/if}
  {:else}
    <div class="panel-empty">Could not load positions. Check that the backend is running on port 9001.</div>
  {/if}
</div>

<style>
  .page {
    padding: var(--page-py) var(--page-px);
    width: 100%;
  }
  .gap {
    height: 24px;
  }
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 14px;
  }
  .toolbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .group-label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  .picked {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
    font-size: var(--text-sm);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px 4px 10px;
    border-radius: var(--radius-pill);
    background: rgba(var(--ink-rgb), 0.06);
    font-weight: var(--weight-semibold);
  }
  .chip i {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    background: var(--up);
  }
  .chip.dn i {
    background: var(--dn);
  }
  .chip i.ph {
    background: var(--ink);
  }
  .x {
    width: 18px;
    height: 18px;
    padding: 0;
    border: none;
    border-radius: var(--radius-pill);
    background: var(--border-08);
    color: var(--dim-55);
    font-size: 12px;
    line-height: 18px;
    cursor: pointer;
  }
  .x:hover {
    color: var(--text);
  }
  .meta {
    color: var(--dim-55);
  }
  .meta .pos {
    color: var(--up);
  }
  .meta .neg {
    color: var(--dn);
  }
  .pick-hint {
    padding: 26px;
    text-align: center;
    font-size: var(--text-sm);
    color: var(--dim-55);
    background: var(--surface);
    border: 1px dashed var(--border-12);
    border-radius: var(--radius-lg);
  }
  .panel-empty {
    padding: 40px;
    text-align: center;
    color: var(--dim-55);
  }
</style>
