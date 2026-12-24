<script lang="ts" module>
  /** One bar of a filter histogram, and what its tooltip says. */
  export interface HistBar {
    key: string | number;
    /** Where the bar sits and how wide it is, in % of the chart. */
    left: number;
    width: number;
    height: number;
    /** CSS background; null for the faint "outside the filter" colour. */
    fill: string | null;
    /** The tooltip's first line, e.g. "ABV/50 50–60%". */
    label: string;
    count: number;
    wins: number;
    pnl: number;
    /** How many of the band the filter keeps; null while it filters none. */
    kept: number | null;
  }

  /** Count, wins and realized P&L per bin, from parallel readings and P&L
   *  (a reading that's null or undefined falls in no bin). */
  export function binStats<T>(
    values: (T | null | undefined)[],
    pnl: number[] | undefined,
    bins: number,
    binOf: (v: T) => number,
    keeps: (v: T) => boolean,
  ): { count: number; wins: number; pnl: number; kept: number }[] {
    const out = Array.from({ length: bins }, () => ({ count: 0, wins: 0, pnl: 0, kept: 0 }));
    values.forEach((v, i) => {
      if (v === null || v === undefined) return;
      const b = out[binOf(v)];
      const p = pnl?.[i] ?? 0;
      b.count++;
      b.pnl += p;
      if (p > 0) b.wins++;
      if (keeps(v)) b.kept++;
    });
    return out;
  }
</script>

<script lang="ts">
  /**
   * The bars of a Filters-popover histogram (BreadthRangeFilter,
   * PriceChangeFilter), with hover: the bar under the pointer darkens, the
   * rest fade, and a tooltip above it says how many positions fall in the
   * band, their win rate and realized P&L, and how many the filter keeps.
   * Pointer-only, like the bars themselves -- the filter's own inputs are
   * what keyboards and screen readers use.
   */
  import type { Snippet } from "svelte";
  import { fmtMoney, toneOf } from "$lib/format";

  interface Props {
    bars: HistBar[];
    /** The chart's height in px. */
    height: number;
    /** Drawn over the bars, e.g. a threshold mark. */
    children?: Snippet;
  }
  let { bars, height, children }: Props = $props();

  let hovered = $state<number | null>(null);
  const tip = $derived(hovered !== null ? bars[hovered] : undefined);

  /** Which bar a pointer x (in px, from the chart's left) is over. */
  function barAt(e: PointerEvent & { currentTarget: HTMLDivElement }): number | null {
    const r = e.currentTarget.getBoundingClientRect();
    const pct = ((e.clientX - r.left) / r.width) * 100;
    const i = bars.findIndex((b) => pct >= b.left && pct < b.left + b.width);
    return i < 0 ? null : i;
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="hist"
  class:hovering={tip !== undefined}
  style:height="{height}px"
  aria-hidden="true"
  onpointermove={(e) => (hovered = barAt(e))}
  onpointerleave={() => (hovered = null)}
>
  {#each bars as b, i (b.key)}
    <span
      class="bar"
      class:hov={hovered === i}
      style:left="{b.left}%"
      style:width="calc({b.width}% - 3px)"
      style:height="{b.height}px"
      style:background={b.fill}
    ></span>
  {/each}
  {@render children?.()}
  {#if tip}
    <div
      class="tip"
      class:at-left={tip.left + tip.width / 2 < 18}
      class:at-right={tip.left + tip.width / 2 > 82}
      style:left="{tip.left + tip.width / 2}%"
      style:bottom="{tip.height + 6}px"
    >
      <div class="t-head">{tip.label}</div>
      {#if tip.count}
        <div class="t-row">
          <b>{tip.count}</b> position{tip.count === 1 ? "" : "s"} · {Math.round((tip.wins / tip.count) * 100)}% win
        </div>
        <div class="t-row">P&amp;L <b class={toneOf(tip.pnl)}>{fmtMoney(tip.pnl)}</b></div>
        {#if tip.kept !== null}<div class="t-row">{tip.kept} of {tip.count} kept</div>{/if}
      {:else}
        <div class="t-row">No positions</div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .hist {
    position: relative;
  }
  .bar {
    position: absolute;
    bottom: 0;
    margin-left: 1.5px;
    border-radius: 2px 2px 0 0;
    background: var(--border-12);
    transition: opacity 0.12s;
  }
  .hovering .bar {
    opacity: 0.35;
  }
  .hovering .bar.hov {
    opacity: 1;
    filter: saturate(1.5) brightness(0.82);
    box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--text) 55%, transparent);
  }
  .tip {
    position: absolute;
    z-index: 3;
    transform: translateX(-50%);
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: var(--ink);
    color: var(--on-ink);
    font-size: var(--text-2xs);
    line-height: 1.45;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    box-shadow: 0 6px 18px rgba(12, 13, 16, 0.25);
    pointer-events: none;
  }
  .tip.at-left {
    transform: translateX(-12px);
  }
  .tip.at-right {
    transform: translateX(calc(-100% + 12px));
  }
  .t-head {
    font-weight: var(--weight-bold);
    margin-bottom: 1px;
  }
  .t-row {
    opacity: 0.85;
  }
  .t-row b {
    font-weight: var(--weight-bold);
  }
  .t-row .pos {
    color: var(--up);
  }
  .t-row .neg {
    color: var(--dn);
  }
</style>
