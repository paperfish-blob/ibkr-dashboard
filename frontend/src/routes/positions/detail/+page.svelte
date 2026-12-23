<script lang="ts">
  /**
   * One position's detail: the same PositionDetailView as the Positions
   * page's side panel, inside the normal page -- the panel's own bar and
   * footer are left out; a breadcrumb, refresh and close take their place.
   * No dynamic [param] route -- adapter-static prerenders every route ahead
   * of time, which can't work for an open-ended set of symbols, so the
   * identifying fields travel as a query string instead (see
   * positionDetailParams/findPositionByParams in $lib/api) and get resolved
   * against the same positions the list page already loaded.
   */
  import { onMount } from "svelte";
  import { page } from "$app/stores";
  import { goto } from "$app/navigation";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import SkeletonCard from "$lib/components/SkeletonCard.svelte";
  import AlertBar from "$lib/components/AlertBar.svelte";
  import PositionDetailView, { TWO_COLUMN_WIDTH } from "$lib/components/PositionDetailView.svelte";
  import { findPositionByParams } from "$lib/api";
  import { positions, positionsLoading, positionsError, refreshPositions } from "$lib/stores";

  const POLL_MS = 30_000;
  let refreshing = $state(false);
  let innerWidth = $state(typeof window !== "undefined" ? window.innerWidth : TWO_COLUMN_WIDTH);
  const columns = $derived<1 | 2>(innerWidth >= TWO_COLUMN_WIDTH ? 2 : 1);

  const position = $derived(
    $positions ? findPositionByParams($positions.positions, $page.url.searchParams) : undefined,
  );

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

<svelte:window bind:innerWidth />
<svelte:head><title>{position?.symbol ?? "Position"} · IBKR Realized P&L</title></svelte:head>

<div class="page">
  <PageHeader marginBottom="4px" onRefresh={handleRefresh} {refreshing} onClose={() => goto("/positions")}>
    {#snippet left()}
      <div class="crumb">
        <a href="/positions">Positions</a>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M6 4l4 4-4 4" />
        </svg>
        <span>{position?.symbol ?? ($positionsLoading ? "…" : "Not found")}</span>
      </div>
    {/snippet}
  </PageHeader>

  <AlertBar messages={[$positionsError]} />

  {#if $positionsLoading && !$positions}
    <SkeletonCard height={480} rows={8} />
  {:else if position}
    <PositionDetailView {position} {columns} />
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
  }
  .crumb a {
    color: var(--dim-55);
  }
  .crumb svg {
    width: 11px;
    height: 11px;
    flex: none;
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
