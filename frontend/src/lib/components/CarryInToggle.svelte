<script lang="ts">
  /**
   * The Carry-in only switch on Positions and Positions Stats: while it's on
   * the page asks the API for carry-ins only (lib/positionFilters
   * carryInModeFor). `count` is the API's carry_in_count, every carry-in in
   * the period whatever the page asked for; with none there's no switch.
   */
  import type { PosGroupBy } from "$lib/stores";

  interface Props {
    active: boolean;
    count: number;
    /** For the tooltip: under Entry date carry-ins are left out unless it's on. */
    groupBy: PosGroupBy;
    onToggle: () => void;
  }
  let { active, count, groupBy, onToggle }: Props = $props();
</script>

{#if count > 0}
  <button
    class="carry-toggle"
    class:active
    onclick={onToggle}
    title={groupBy === "entry"
      ? "Positions whose opening trade is outside the fetched date range -- left out under Entry date unless this is on"
      : "Positions whose opening trade is outside the fetched date range"}
  >
    <span class="box"></span>
    Carry-in only
    <span class="count">{count}</span>
  </button>
{/if}

<style>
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
</style>
