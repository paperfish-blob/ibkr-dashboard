<script lang="ts">
  /**
   * The Positions table with its side panel: click a ticker and the panel
   * opens beside the table, Up/Down step through the rows in the table's
   * own order, and the open row stays highlighted. Any page that lists
   * positions drops this in with the positions it wants shown -- filtering,
   * grouping controls and totals stay with the page. The table's own search
   * box (symbol, journal tags, note) narrows the table and the panel's
   * previous/next only, not the page around it.
   */
  import type { Snippet } from "svelte";
  import PositionsTable, { groupPositionsByDay, type ExtraColumn } from "./PositionsTable.svelte";
  import PositionSidePanel from "./PositionSidePanel.svelte";
  import { findPositionByParams, positionDetailParams, type Position } from "$lib/api";
  import { positions as allPositions } from "$lib/stores";
  import { journal } from "$lib/journal";
  import { searchPositions } from "$lib/positionSearch";
  import type { PosGroupBy } from "$lib/stores";

  interface Props {
    /** The rows to show, already filtered by the page. */
    positions: Position[];
    currency?: string;
    groupBy?: PosGroupBy;
    /** The table's Return column (see PositionsTable). */
    showReturn?: boolean;
    /** The table's R column: realized P&L ÷ this (see PositionsTable). */
    oneR?: number | null;
    /** Every position the page loaded, for the side panel to find one whose
     *  row a filter has hidden. Defaults to the shared positions store; the
     *  Positions page passes its own response, which it loads instead. */
    all?: Position[];
    /** Columns after Realized P&L, pinned with it (see PositionsTable). */
    extraColumns?: ExtraColumn[];
    /** A block above the side panel's detail (see PositionSidePanel). */
    panelTop?: Snippet<[Position]>;
  }
  let {
    positions,
    currency = "USD",
    groupBy = "exit",
    showReturn = false,
    oneR = null,
    all,
    extraColumns,
    panelTop,
  }: Props = $props();
  const lookup = $derived(all ?? $allPositions?.positions ?? null);

  let search = $state("");
  const shown = $derived(searchPositions(positions, search, $journal));

  // Which position the panel shows, by its detail-page key rather than the
  // object itself -- positions are replaced on every poll, and a key
  // survives that, plus filter and grouping changes.
  let panelKey = $state<string | null>(null);
  const keyOf = (p: Position) => positionDetailParams(p).toString();
  // The table's own on-screen order, so previous/next walk the rows exactly
  // as they're shown.
  const tableOrder = $derived(groupPositionsByDay(shown, groupBy).flatMap((g) => g.rows.map((r) => r.p)));
  const panelIndex = $derived(panelKey === null ? -1 : tableOrder.findIndex((p) => keyOf(p) === panelKey));
  // Still shown after a filter change hides its row -- it just drops out of
  // previous/next until it's back in the list.
  const panelPosition = $derived.by((): Position | null => {
    if (panelKey === null) return null;
    if (panelIndex >= 0) return tableOrder[panelIndex];
    return lookup ? (findPositionByParams(lookup, new URLSearchParams(panelKey)) ?? null) : null;
  });
  // Gone from the data entirely (e.g. a different period loaded) -- nothing
  // left to show.
  $effect(() => {
    if (panelKey !== null && lookup && !panelPosition) panelKey = null;
  });
  function stepPanel(delta: 1 | -1) {
    const next = tableOrder[panelIndex + delta];
    if (panelIndex >= 0 && next) panelKey = keyOf(next);
  }
</script>

<PositionsTable
  positions={shown}
  total={positions.length}
  {currency}
  {groupBy}
  {showReturn}
  {oneR}
  {extraColumns}
  {search}
  onSearch={(q) => (search = q)}
  onOpen={(p) => (panelKey = keyOf(p))}
  selectedKey={panelKey}
/>

{#if panelPosition}
  <PositionSidePanel
    position={panelPosition}
    index={panelIndex}
    count={tableOrder.length}
    onClose={() => (panelKey = null)}
    onStep={stepPanel}
    top={panelTop}
  />
{/if}
