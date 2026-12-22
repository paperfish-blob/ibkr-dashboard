<script lang="ts">
  /**
   * One position's detail: entry/exit transaction history alongside a chart
   * of the symbol. No dynamic [param] route -- adapter-static prerenders
   * every route ahead of time, which can't work for an open-ended set of
   * symbols, so the identifying fields travel as a query string instead (see
   * positionDetailParams/findPositionByParams in $lib/api) and get resolved
   * against the same positions the list page already loaded.
   *
   * The body (stats, transactions, charts) is PositionDetailView, shared
   * with the Positions page's side panel.
   */
  import { onMount } from "svelte";
  import { page } from "$app/stores";
  import { goto } from "$app/navigation";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import SkeletonCard from "$lib/components/SkeletonCard.svelte";
  import AlertBar from "$lib/components/AlertBar.svelte";
  import PositionDetailView from "$lib/components/PositionDetailView.svelte";
  import { fmtMoney, num, toneOf } from "$lib/format";
  import { findPositionByParams, type CompanyInfoResult } from "$lib/api";
  import { positions, positionsLoading, positionsError, refreshPositions } from "$lib/stores";

  const POLL_MS = 30_000;
  let refreshing = $state(false);

  const position = $derived(
    $positions ? findPositionByParams($positions.positions, $page.url.searchParams) : undefined,
  );

  // Sector/industry for the header subtitle, fetched by PositionDetailView.
  let companyInfo = $state<CompanyInfoResult | null>(null);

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

<svelte:head><title>{position?.symbol ?? "Position"} · IBKR Realized P&L</title></svelte:head>

<div class="page">
  <div class="crumb">
    <a href="/positions">Positions</a>
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
      <path d="M6 4l4 4-4 4" />
    </svg>
    <span>{position?.symbol ?? ($positionsLoading ? "…" : "Not found")}</span>
  </div>

  {#snippet industrySubtitle()}
    {companyInfo?.sector} &rsaquo; {companyInfo?.industry}
  {/snippet}

  <PageHeader
    eyebrow="Round-trip P&amp;L · Flex statement"
    title={position?.symbol ?? "Position"}
    subtitle={companyInfo?.ok && companyInfo.sector && companyInfo.industry ? industrySubtitle : undefined}
    sticky
    onRefresh={handleRefresh}
    {refreshing}
    onClose={() => goto("/positions")}
  >
    {#snippet right()}
      {#if position}
        <span class="dir {position.direction}">{position.direction.toUpperCase()}</span>
        {#if position.is_carry_in}
          <span
            class="badge"
            title="Opened before the fetched date range -- entry date, price and true position size are unknown"
          >
            CARRY-IN
          </span>
        {/if}
        <span class="total {position.realized_pnl === null ? '' : toneOf(num(position.realized_pnl))}">
          {position.realized_pnl === null ? "open" : fmtMoney(num(position.realized_pnl), position.currency)}
        </span>
      {/if}
    {/snippet}
  </PageHeader>

  <AlertBar messages={[$positionsError]} />

  {#if $positionsLoading && !$positions}
    <SkeletonCard height={480} rows={8} />
  {:else if position}
    <PositionDetailView {position} bind:companyInfo />
  {:else}
    <div class="panel-empty">
      Position not found. It may not exist in the currently selected period, or the link is stale.
    </div>
  {/if}
</div>

<style>
  .page {
    padding: var(--page-py) var(--page-px);
    width: 100%;
  }

  .crumb {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--text-xs);
    color: var(--dim-55);
    /* PageHeader's sticky variant pulls itself up by --page-py to bleed
       edge-to-edge; without at least that much clearance below, it slides
       up over this row instead of sitting under it. */
    margin-bottom: var(--page-py);
  }
  .crumb a {
    color: var(--dim-55);
  }
  .crumb svg {
    width: 11px;
    height: 11px;
    flex: none;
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
  .badge {
    display: inline-block;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.04em;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--dim-45);
    border: 1px dashed var(--border);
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
