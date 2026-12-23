<script lang="ts">
  /**
   * The row under a card's header saying which breadth-at-entry ranges are
   * on, each removable, with how many positions they leave -- shown only
   * while a range is set (the caller decides).
   */
  import { ANY_BREADTH, isAnyBreadth, type BreadthRange } from "$lib/stores";

  interface Props {
    abv50: BreadthRange;
    abv200: BreadthRange;
    onChange: (ma: 50 | 200, range: BreadthRange) => void;
    matched: number;
    total: number;
    /** Months whose P&L sign the filter flips (in range vs all positions). */
    flips?: number;
  }
  let { abv50, abv200, onChange, matched, total, flips = 0 }: Props = $props();

  const fmt = (v: number) => String(Math.round(v * 10) / 10);
  function describe(ma: 50 | 200, [lo, hi]: BreadthRange): string {
    const span = lo <= 0 ? `under ${fmt(hi)}%` : hi >= 100 ? `over ${fmt(lo)}%` : `${fmt(lo)}–${fmt(hi)}%`;
    return `ABV/${ma} ${span}`;
  }
  const chips = $derived(
    (
      [
        [50, abv50],
        [200, abv200],
      ] as const
    ).filter(([, r]) => !isAnyBreadth(r)),
  );
</script>

<div class="row">
  <span class="lbl">Breadth at entry</span>
  {#each chips as [ma, r] (ma)}
    <span class="chip">
      {describe(ma, r)}
      <button class="x" onclick={() => onChange(ma, ANY_BREADTH)} aria-label="Remove the ABV/{ma} range">×</button>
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
