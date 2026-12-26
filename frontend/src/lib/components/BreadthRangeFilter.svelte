<script lang="ts">
  /**
   * One breadth measure's range filter in the Positions Filters popover:
   * the range typed in the header, a slider over a bar chart of where the
   * positions in view were entered, and quick picks. All three stay in
   * step -- drag a handle and the numbers follow, type a number (committed
   * on Enter or leaving the box) and the handle moves, pick a preset and
   * both move. "Not" turns it round: keep the readings outside the range.
   */
  import { GREEN, ORANGE, RED, breadthLevelColor } from "$lib/breadthZones";
  import { breadthMatches, breadthRange, isAnyBreadth, type BreadthRange } from "$lib/stores";
  import HistBars, { binStats, type HistBar } from "./HistBars.svelte";

  interface Props {
    label: string;
    /** Each position's reading at entry (null: none), before this filter. */
    values: (number | null)[];
    /** Each position's realized P&L, alongside values -- for the bars'
     *  tooltips. */
    pnl?: number[];
    range: BreadthRange;
    /** Keep the readings outside the range instead. */
    not?: boolean;
    onChange: (range: BreadthRange, not: boolean) => void;
  }
  let { label, values, pnl, range, not = false, onChange }: Props = $props();

  const PICKS: { label: string; range: BreadthRange }[] = [
    { label: "Any", range: [0, 100] },
    { label: "Under 30", range: [0, 30] },
    { label: "30–50", range: [30, 50] },
    { label: "50–70", range: [50, 70] },
    { label: "Over 70", range: [70, 100] },
  ];
  // The strips' zones, shaded on the track: washed out, low, high, stretched.
  const ZONES = [
    { from: 0, to: 20, color: GREEN },
    { from: 20, to: 30, color: ORANGE },
    { from: 70, to: 80, color: ORANGE },
    { from: 80, to: 100, color: RED },
  ];
  const BAR_MAX_PX = 30;
  /** A band the range covers, outside the strips' coloured zones. */
  const ON_FILL = "rgba(91, 108, 255, 0.6)";

  const [lo, hi] = $derived(breadthRange(range));
  const any = $derived(isAnyBreadth([lo, hi]));
  // Not means nothing while the range is Any, so it reads as off.
  const inverted = $derived(not && !any);
  const count = $derived(values.filter((v) => breadthMatches(v, [lo, hi], inverted)).length);

  /** A new range keeps Not, unless it is Any, which has no outside. */
  function emit(r: BreadthRange) {
    onChange(r, isAnyBreadth(r) ? false : not);
  }
  /** Where the track is filled: the range, or both ends around it under Not. */
  const fills = $derived(
    inverted
      ? [
          { left: 0, width: lo },
          { left: hi, width: 100 - hi },
        ]
      : [{ left: lo, width: hi - lo }],
  );

  /** Positions entered in each 10-point band, coloured by the strips'
   *  levels while the range covers the band. */
  const bars = $derived.by((): HistBar[] => {
    const stats = binStats(values, pnl, 10, (v) => Math.min(9, Math.floor(v / 10)), (v) =>
      breadthMatches(v, [lo, hi], inverted),
    );
    const top = Math.max(1, ...stats.map((b) => b.count));
    return stats.map((b, i) => {
      // Under Not, a band counts unless it lies wholly inside the range.
      const on = inverted ? !(i * 10 >= lo && i * 10 + 10 <= hi) : i * 10 < hi && i * 10 + 10 > lo;
      return {
        key: i,
        left: i * 10,
        width: 10,
        height: b.count ? Math.max(2, Math.round((b.count / top) * BAR_MAX_PX)) : 0,
        fill: on ? (breadthLevelColor(i * 10 + 5) ?? ON_FILL) : null,
        label: `${label} ${i * 10}–${i * 10 + 10}%`,
        count: b.count,
        wins: b.wins,
        pnl: b.pnl,
        kept: any ? null : b.kept,
      };
    });
  });

  const fmt = (v: number) => String(Math.round(v * 10) / 10);

  function typed(which: 0 | 1, e: Event & { currentTarget: HTMLInputElement }) {
    const raw = e.currentTarget.value.trim();
    // An emptied box means that end is open.
    const v = raw === "" ? (which === 0 ? 0 : 100) : Number(raw);
    if (!Number.isFinite(v)) {
      e.currentTarget.value = fmt(which === 0 ? lo : hi);
      return;
    }
    const next = breadthRange(which === 0 ? [v, hi] : [lo, v]);
    emit(next);
    // The box may have held something the range clamped or reordered.
    e.currentTarget.value = fmt(next[which]);
  }
  function dragged(which: 0 | 1, e: Event & { currentTarget: HTMLInputElement }) {
    const v = Number(e.currentTarget.value);
    // The handles don't cross: each stops at the other.
    emit(which === 0 ? [Math.min(v, hi), hi] : [lo, Math.max(v, lo)]);
  }
</script>

<div class="measure">
  <div class="head">
    <span class="label">{label} <span class="count">· {any ? `Any · ${values.length}` : inverted ? `outside · ${count}` : count} position{(any ? values.length : count) === 1 ? "" : "s"}</span>{#if !any}<button
          class="clear"
          aria-label="Clear {label}"
          onclick={() => emit([0, 100])}>Clear</button
        >{/if}</span>
    <span class="ends">
      <button
        class="not"
        class:on={inverted}
        disabled={any}
        aria-pressed={inverted}
        title={any ? "Set a range first" : inverted ? "Keeping readings outside the range" : "Keep readings outside the range instead"}
        onclick={() => onChange([lo, hi], !not)}
      >Not</button>
      <input
        type="number"
        min="0"
        max="100"
        step="0.5"
        value={fmt(lo)}
        aria-label="{label} from, %"
        onchange={(e) => typed(0, e)}
      /><span class="pct">%</span><span class="to">–</span><input
        type="number"
        min="0"
        max="100"
        step="0.5"
        value={fmt(hi)}
        aria-label="{label} to, %"
        onchange={(e) => typed(1, e)}
      /><span class="pct">%</span>
    </span>
  </div>

  <div class="hist"><HistBars {bars} height={32} /></div>

  <div class="slider">
    <div class="track">
      {#each ZONES as z (z.from)}
        <span class="zone" style:left="{z.from}%" style:width="{z.to - z.from}%" style:background={z.color}></span>
      {/each}
      {#each fills as f (f.left)}
        <span class="fill" style:left="{f.left}%" style:width="{f.width}%"></span>
      {/each}
      {#if inverted}<span class="gap" style:left="{lo}%" style:width="{hi - lo}%"></span>{/if}
    </div>
    <input type="range" min="0" max="100" step="0.5" value={lo} aria-label="{label} from" oninput={(e) => dragged(0, e)} />
    <input type="range" min="0" max="100" step="0.5" value={hi} aria-label="{label} to" oninput={(e) => dragged(1, e)} />
  </div>
  <div class="scale" aria-hidden="true">
    {#each [0, 20, 30, 50, 70, 80, 100] as t (t)}<span style:left="{t}%">{t}</span>{/each}
  </div>

  <div class="picks">
    {#each PICKS as p (p.label)}
      <button class="pick" class:active={lo === p.range[0] && hi === p.range[1]} onclick={() => emit(p.range)}>
        {p.label}
      </button>
    {/each}
  </div>
</div>

<style>
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  .label {
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    white-space: nowrap;
  }
  .clear {
    margin-left: 8px;
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font-family: inherit;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .clear:hover {
    color: var(--dn);
  }
  .count {
    margin-left: 2px;
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .ends {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .not {
    margin-right: 3px;
    padding: 4px 7px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--dim-55);
    font-family: inherit;
    font-size: var(--text-2xs);
    font-weight: var(--weight-bold);
    cursor: pointer;
  }
  .not:hover:not(:disabled):not(.on) {
    color: var(--text);
  }
  .not.on {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .not:disabled {
    color: var(--dim-20);
    cursor: default;
  }
  .ends input {
    width: 54px;
    box-sizing: border-box;
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .ends input:focus {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  .pct {
    font-size: var(--text-2xs);
    color: var(--dim-55);
  }
  .to {
    margin: 0 2px;
    font-size: var(--text-xs);
    color: var(--dim-45);
  }

  .hist {
    margin-bottom: 3px;
  }

  /* Two range inputs stacked on one track: each input ignores the pointer
     except on its own thumb, so either handle can be dragged. Each input
     is a thumb's width wider than the track, so a handle's centre lands
     exactly on its value. */
  .slider {
    position: relative;
    height: 16px;
  }
  .track {
    position: absolute;
    left: 0;
    right: 0;
    top: 5px;
    height: 6px;
    border-radius: 3px;
    background: var(--surface-06);
    overflow: hidden;
  }
  .zone {
    position: absolute;
    top: 0;
    bottom: 0;
    opacity: 0.22;
  }
  .fill {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--accent);
    opacity: 0.85;
  }
  /* The range itself, left out under Not. */
  .gap {
    position: absolute;
    top: 0;
    bottom: 0;
    background: repeating-linear-gradient(45deg, var(--border-12) 0 3px, transparent 3px 6px);
  }
  .slider input {
    position: absolute;
    left: -8px;
    top: 0;
    width: calc(100% + 16px);
    height: 16px;
    margin: 0;
    background: transparent;
    -webkit-appearance: none;
    appearance: none;
    pointer-events: none;
  }
  .slider input::-webkit-slider-runnable-track {
    height: 16px;
    background: transparent;
  }
  .slider input::-moz-range-track {
    background: transparent;
  }
  .slider input::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 16px;
    height: 16px;
    box-sizing: border-box;
    border: 2px solid var(--accent);
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgba(12, 13, 16, 0.25);
    cursor: grab;
    pointer-events: auto;
  }
  .slider input::-moz-range-thumb {
    width: 12px;
    height: 12px;
    border: 2px solid var(--accent);
    border-radius: 50%;
    background: #fff;
    cursor: grab;
    pointer-events: auto;
  }
  .slider input:focus {
    outline: none;
  }
  .slider input:focus-visible::-webkit-slider-thumb {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .scale {
    position: relative;
    height: 13px;
    margin-top: 4px;
    font-size: 9.5px;
    color: var(--dim-45);
    font-variant-numeric: tabular-nums;
  }
  .scale span {
    position: absolute;
    transform: translateX(-50%);
  }
  .scale span:first-child {
    transform: none;
  }
  .scale span:last-child {
    transform: translateX(-100%);
  }

  .picks {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 6px;
  }
  .pick {
    padding: 4px 9px;
    border: none;
    border-radius: var(--radius-pill);
    background: var(--surface-04);
    color: var(--dim-55);
    font-family: inherit;
    font-size: 10px;
    font-weight: var(--weight-medium);
    cursor: pointer;
  }
  .pick:hover:not(.active) {
    color: var(--text);
  }
  .pick.active {
    background: var(--accent);
    color: #fff;
  }
</style>
