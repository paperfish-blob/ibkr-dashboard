<script lang="ts">
  /**
   * The row under a card's header saying which filters are on (see
   * lib/positionFilters' filterChips), each removable, with how many
   * positions they leave -- shown only while one is set (the caller
   * decides).
   */
  import type { FilterChip } from "$lib/positionFilters";

  interface Props {
    chips: FilterChip[];
    matched: number;
    total: number;
    /** Months whose P&L sign the filters flip (kept vs all positions). */
    flips?: number;
  }
  let { chips, matched, total, flips = 0 }: Props = $props();
</script>

<div class="row">
  <span class="lbl">Filtered</span>
  {#each chips as c (c.key)}
    <span class="chip">
      {c.label}
      <button class="x" onclick={c.remove} aria-label="Remove {c.label}">×</button>
    </span>
  {/each}
  <span class="note">
    {matched} of {total} positions{flips ? ` · ${flips} ${flips === 1 ? "month changes" : "months change"} sign` : ""}
  </span>
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin: 12px 22px 0;
    padding: 7px 10px;
    border-radius: var(--radius-md);
    background: var(--accent-bg);
    border: 1px solid color-mix(in srgb, var(--accent) 22%, transparent);
  }
  .lbl {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--accent);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--accent);
    background: var(--surface);
    border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
    border-radius: var(--radius-pill);
    padding: 2px 4px 2px 9px;
    font-variant-numeric: tabular-nums;
  }
  .x {
    font-family: inherit;
    border: none;
    background: none;
    color: var(--accent);
    font-size: 13px;
    line-height: 1;
    cursor: pointer;
    padding: 0 3px;
  }
  .note {
    margin-left: auto;
    font-size: var(--text-2xs);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
</style>
