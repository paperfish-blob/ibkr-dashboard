<script lang="ts">
  import { onMount } from "svelte";
  import { browser } from "$app/environment";
  import { afterNavigate, goto } from "$app/navigation";
  import { page } from "$app/state";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import HeadlineStat from "$lib/components/HeadlineStat.svelte";
  import CumulativeChart from "$lib/components/CumulativeChart.svelte";
  import MonthlyPnL from "$lib/components/MonthlyPnL.svelte";
  import IndexBenchmark from "$lib/components/IndexBenchmark.svelte";
  import StatusBadges from "$lib/components/StatusBadges.svelte";
  import SkeletonCard from "$lib/components/SkeletonCard.svelte";
  import AlertBar from "$lib/components/AlertBar.svelte";
  import PeriodPicker from "$lib/components/PeriodPicker.svelte";
  import { api, type OHLCVBar } from "$lib/api";
  import { pnl, pnlLoading, pnlError, refreshPnL, setPeriod, monthlyPnlView, type MonthlyPnlView } from "$lib/stores";

  const POLL_MS = 30_000;
  let refreshing = $state(false);

  // The top-nav "Overview" link carries this to land on a clean view --
  // same idea as the Positions page's own nav-reset, since $period is
  // shared across every page and would otherwise carry over whatever year
  // was last selected elsewhere. Handled both at mount and via
  // afterNavigate: a click while already on "/" is a same-route
  // navigation, which SvelteKit serves by reusing this component instance
  // rather than remounting it, so a plain one-time check would miss it.
  function handleReset(url: URL) {
    if (url.searchParams.get("reset") !== "1") return;
    setPeriod("all");
    monthlyPnlView.set("charts");
    // Nothing else rewrites this page's URL, so `reset=1` would otherwise
    // sit in the address bar forever -- unlike Transactions/Positions,
    // which already have a store->URL sync effect that naturally drops it.
    goto("/", { replaceState: true, noScroll: true, keepFocus: true });
  }
  if (browser) handleReset(page.url);
  afterNavigate(({ to }) => {
    if (to) handleReset(to.url);
  });

  // Month hovered in MonthlyPnL, synced to IndexBenchmark's own chart so a
  // month highlighted in one highlights in both.
  let hoveredMonth = $state<string | null>(null);

  // 1Y (252 trading days ~= 365 calendar days) plus MA200's own warm-up
  // buffer (400 calendar days, same reasoning as the position detail page's
  // MA200_WARMUP_DAYS) -- the index chart's own 1Y tile needs a full year of
  // real bars behind it, not just enough for the moving averages. This is
  // also the floor for MonthlyPnL's month-hover zoom: hovering a month
  // older than what's actually been fetched has no bars to zoom to (see
  // SymbolChart's own fallback for when that still happens), so once $pnl
  // reveals the account goes back further than this, the window grows to
  // cover it -- the common case (recent-only data, or one year selected)
  // still costs a single fetch.
  const IDX_LOOKBACK_MIN_DAYS = 765;
  let qqqBars = $state<OHLCVBar[]>([]);
  let qqqLookbackDays = $state(IDX_LOOKBACK_MIN_DAYS);

  $effect(() => {
    const earliest = $pnl?.series[0]?.date;
    if (!earliest) return;
    const daysSince = Math.ceil((Date.now() - new Date(earliest).getTime()) / 86_400_000);
    const needed = daysSince + 400;
    if (needed > qqqLookbackDays) qqqLookbackDays = needed;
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

  // "All" merges only the years already downloaded, so it has to say which.
  const coverage = $derived.by(() => {
    const years = $pnl?.years_covered ?? [];
    if ($pnl?.period !== "all" || years.length <= 1) return null;
    return `Covering ${years.slice().sort().join(", ")} — add more on the History page.`;
  });

  async function handleRefresh() {
    refreshing = true;
    try {
      await refreshPnL();
    } finally {
      refreshing = false;
    }
  }

  onMount(() => {
    refreshPnL();
    const id = setInterval(() => refreshPnL(), POLL_MS);
    return () => clearInterval(id);
  });
</script>

<svelte:head><title>Transactions Overview · IBKR Realized P&L</title></svelte:head>

<div class="page">
  <PageHeader
    eyebrow="Account performance · Realized P&L"
    title="Transactions Overview"
    sticky
    onRefresh={handleRefresh}
    {refreshing}
  >
    {#snippet right()}
      <PeriodPicker />
      {#if $pnl}
        <StatusBadges
          gateway={$pnl.gateway}
          flexOk={$pnl.flex_ok}
          flexFetchedAt={$pnl.flex_fetched_at}
          tradeCount={$pnl.trade_count}
          todaySource={$pnl.today_source}
        />
      {/if}
    {/snippet}
  </PageHeader>

  <AlertBar messages={[$pnlError, $pnl?.flex_error, $pnl?.currency_warning]} />

  {#if coverage}
    <div class="coverage">{coverage}</div>
  {/if}

  {#if $pnlLoading && !$pnl}
    <SkeletonCard height={168} rows={2} />
    <div class="gap"></div>
    <SkeletonCard height={360} rows={4} />
  {:else if $pnl}
    <HeadlineStat data={$pnl} />
    <div class="gap"></div>
    <CumulativeChart series={$pnl.series} currency={$pnl.currency} />
    <div class="gap"></div>
    <div class="side-grid">
      <MonthlyPnL
        series={$pnl.series}
        currency={$pnl.currency}
        onHoverMonth={(m) => (hoveredMonth = m)}
        view={$monthlyPnlView}
        onViewChange={(v: MonthlyPnlView) => monthlyPnlView.set(v)}
      />
      <IndexBenchmark symbol="QQQ" name="Nasdaq 100" bars={qqqBars} highlightMonth={hoveredMonth} />
    </div>
  {:else}
    <div class="panel-empty">
      Could not load P&amp;L. Check that the backend is running on port 9001.
    </div>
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
  .side-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 18px;
    align-items: start;
  }
  @media (max-width: 900px) {
    .side-grid {
      grid-template-columns: 1fr;
    }
  }
  .coverage {
    font-size: var(--text-xs);
    color: var(--dim-55);
    margin-bottom: 12px;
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
