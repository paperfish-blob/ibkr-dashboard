<script lang="ts" module>
  import type { Position as ModPosition } from "$lib/api";
  import type { StatsUnit } from "$lib/stores";

  /** A position with what it measured, in the histogram's unit: R, % or ADR. */
  export interface ReturnItem {
    p: ModPosition;
    v: number;
  }

  /** The bars for each unit: from `lo` to `hi`, `step` wide; the end bars
   *  hold everything past them. */
  interface Scale {
    lo: number;
    hi: number;
    step: number;
    ticks: number[];
    suffix: string;
  }
  export const SCALES: Record<StatsUnit, Scale> = {
    pct: { lo: -10, hi: 10, step: 1, ticks: [-10, -5, 0, 5, 10], suffix: "%" },
    r: { lo: -4, hi: 10, step: 0.5, ticks: [-4, -2, -1, 0, 1, 2, 3, 5, 10], suffix: "R" },
    adr: { lo: -1.5, hi: 3, step: 0.25, ticks: [-1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3], suffix: "" },
  };
  const binCount = (s: Scale) => Math.round((s.hi - s.lo) / s.step) + 1;

  /** The bar a value falls in, counted from the left: −0.4% is the −1% to
   *  0% bar. */
  export function binOf(v: number, unit: StatsUnit): number {
    const s = SCALES[unit];
    return Math.max(0, Math.min(binCount(s) - 1, Math.floor((v - s.lo) / s.step)));
  }

  /** Whether a bar holds losses (it sits left of zero). */
  export function binIsLoss(bin: number, unit: StatsUnit): boolean {
    return SCALES[unit].lo + bin * SCALES[unit].step < 0;
  }

  const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

  /** "−1% to 0%", "−3.5R or worse", "+10R or more", "−0.5 to −0.25 ADR". */
  export function binLabel(bin: number, unit: StatsUnit): string {
    const s = SCALES[unit];
    const at = (i: number) => `${signed(s.lo + i * s.step)}${s.suffix}`;
    const end = unit === "adr" ? " ADR" : "";
    if (bin === 0) return `${at(1)}${end} or worse`;
    if (bin === binCount(s) - 1) return `${at(bin)}${end} or more`;
    return `${at(bin)} to ${at(bin + 1)}${end}`;
  }
</script>

<script lang="ts">
  /**
   * How big the wins and losses are, one bar per slice of `unit`: in R,
   * each position's P&L ÷ `oneR` (the average loss, so the average loss
   * sits at −1R and the average win at the Avg R:R); in %, its P&L as a %
   * of what it cost to open; in ADR, that % ÷ the stock's average daily
   * range % before the entry (lib/adr), so −1 is a loss as big as its
   * normal day. Losses red, wins green. Bars keep the scale
   * of `base` (every position before the page's filters), so a filter
   * visibly shrinks them, and while `filtered` a dashed outline shows each
   * bar's size before filtering. Clicking a bar picks it (onSelect);
   * clicking it again lets go.
   */
  import type { Snippet } from "svelte";
  import SegToggle from "./SegToggle.svelte";
  import { fmtMoney, fmtMoneyWhole, fmtPriceLike, num, toneOf } from "$lib/format";
  import { fmtAdr, fmtR, fmtReturn } from "$lib/positionReturn";

  interface Props {
    /** The positions to show, after the page's filters. */
    items: ReturnItem[];
    /** The same positions before the filters -- the scale and outlines. */
    base: ReturnItem[];
    unit: StatsUnit;
    onUnit?: (unit: StatsUnit) => void;
    /** 1R in dollars, for the R unit; null when nothing shown lost. */
    oneR?: number | null;
    /** Whether any filter is on (outlines and "before filters" show). */
    filtered?: boolean;
    currency?: string;
    selected?: number | null;
    onSelect?: (bin: number | null) => void;
    /** Under the header, e.g. the filter chips. */
    banner?: Snippet;
    /** How many closed positions have no % (carry-ins), for the note. */
    leftOut?: number;
    /** How many open positions have no % (not finished), for the note. */
    leftOutOpen?: number;
    /** In ADR: how many have no ADR% at all, and how many are still to come
     *  from Yahoo (or couldn't be had this time). */
    noAdr?: number;
    adrWaiting?: number;
    /** What the positions are, by the page's status switch: "closed
     *  positions", "open positions" or "positions". */
    what?: string;
    /** Outlines that aren't "before filtering" but another set of the same
     *  positions (Positions Simulate: the actual ones): the caption's
     *  sentence and the tooltip row's name. Outlines then always show. */
    outline?: { caption: string; row: string };
    /** Shows the R / % of cost / ADR switch. */
    showUnits?: boolean;
    /** Replaces the "1R = ..." line. */
    oneRNote?: string;
  }
  let {
    items,
    base,
    unit,
    onUnit,
    oneR = null,
    filtered = false,
    currency = "USD",
    selected = null,
    onSelect,
    banner,
    leftOut = 0,
    leftOutOpen = 0,
    noAdr = 0,
    adrWaiting = 0,
    what = "closed positions",
    outline,
    showUnits = true,
    oneRNote,
  }: Props = $props();
  const ghosts = $derived(filtered || !!outline);

  const UNITS = [
    { value: "r", label: "R" },
    { value: "pct", label: "% of cost" },
    { value: "adr", label: "ADR" },
  ];
  const isR = $derived(unit === "r");
  const isAdr = $derived(unit === "adr");
  const scale = $derived(SCALES[unit]);
  const nBins = $derived(binCount(scale));
  const BINS = $derived(Array.from({ length: nBins }, (_, i) => i));
  const fmtV = (v: number) => (isR ? fmtR(v) : isAdr ? fmtAdr(v) : fmtReturn(v));
  const pnlOf = (it: ReturnItem) => num(it.p.realized_pnl);

  function byBin(list: ReturnItem[]): ReturnItem[][] {
    const m: ReturnItem[][] = BINS.map(() => []);
    for (const it of list) m[binOf(it.v, unit)].push(it);
    return m;
  }
  const bins = $derived(byBin(items));
  const baseBins = $derived(byBin(base));
  // The outlines set the scale; bars taller than theirs (only when the
  // outlines aren't a superset, as in Positions Simulate) still fit.
  const maxCount = $derived(Math.max(1, ...baseBins.map((l) => l.length), ...bins.map((l) => l.length)));

  const wins = $derived(items.filter((it) => pnlOf(it) > 0));
  const losses = $derived(items.filter((it) => pnlOf(it) < 0));
  const mean = (list: ReturnItem[]) => list.reduce((a, it) => a + it.v, 0) / list.length;
  const avgWin = $derived(wins.length ? mean(wins) : null);
  const avgLoss = $derived(losses.length ? mean(losses) : null);
  const sumPnl = (list: ReturnItem[]) => list.reduce((a, it) => a + pnlOf(it), 0);
  /** Avg win $ ÷ avg loss $, as on the Monthly card. */
  const rr = $derived(
    wins.length && losses.length ? sumPnl(wins) / wins.length / (-sumPnl(losses) / losses.length) : null,
  );

  // The summary: how many losses stayed small, how many wins got big.
  const SMALL_LOSS = $derived(isR ? -1 : isAdr ? -0.5 : -3);
  const BIG_WIN = $derived(isR ? 5 : isAdr ? 1 : 10);
  const smallLosses = $derived(losses.filter((it) => it.v >= SMALL_LOSS).length);
  const bigLosses = $derived(losses.filter((it) => it.v < (isAdr ? -1 : -2)).length);
  const bigWins = $derived(items.filter((it) => it.v >= BIG_WIN));
  const bigWinPnl = $derived(sumPnl(bigWins));
  const total = $derived(sumPnl(items));
  const fmtWhole = (v: number) => fmtMoneyWhole(v, currency);

  /** Where a value sits across the plot, in % of its width. */
  const binW = $derived(100 / nBins);
  const xOf = (v: number) =>
    ((Math.max(scale.lo, Math.min(scale.hi + scale.step * 0.99, v)) - scale.lo) / scale.step) * binW;

  /** A bar's range in dollars, in R. */
  function dollars(bin: number): string {
    if (oneR === null) return "";
    const at = (i: number) => fmtWhole((scale.lo + i * scale.step) * oneR!);
    if (bin === 0) return `${at(1)} or worse`;
    if (bin === nBins - 1) return `${at(bin)} or more`;
    return `${at(bin)} to ${at(bin + 1)}`;
  }

  let hovered = $state<number | null>(null);
  const tip = $derived.by(() => {
    if (hovered === null || hovered >= nBins) return null;
    const list = bins[hovered];
    return {
      label: binLabel(hovered, unit),
      dollars: isR ? dollars(hovered) : "",
      count: list.length,
      share: items.length ? (list.length / items.length) * 100 : 0,
      pnl: sumPnl(list),
      before: baseBins[hovered].length,
      left: (hovered + 0.5) * binW,
      // Near an edge the box hangs inward rather than off the card.
      align: hovered < 3 ? "start" : hovered > nBins - 4 ? "end" : "mid",
    };
  });
</script>

<div class="panel">
  <div class="hd">
    <div class="hd-left">
      <div class="eyebrow">{isR ? "R per position" : isAdr ? "Return in ADR per position" : "Return per position"}</div>
      <div class="title">How big your wins and losses are</div>
      <div class="caption">
        {#if isR}
          Realized P&amp;L in R, half an R per bar, where 1R is the average loss of the positions shown. Losses red, wins
          green. The end bars hold everything past −4R and +10R.
        {:else if isAdr}
          Realized P&amp;L as a % of what you paid, ÷ the stock's ADR% before you opened it: −1 is a loss as big as its
          normal day. A quarter per bar. Losses red, wins green. The end bars hold everything past −1.25 and +3.
        {:else}
          Realized P&amp;L as a % of what you paid, one bar per percent. Losses red, wins green. The end bars hold
          everything past ±10%.
        {/if}{#if outline}{" "}{outline.caption}{:else if filtered}{" "}The dashed outline is the bar before filtering.{/if}
      </div>
    </div>
    <div class="hd-right">
      {#if showUnits}<SegToggle options={UNITS} active={unit} onChange={(v) => onUnit?.(v as StatsUnit)} />{/if}
      {#if isR && oneRNote}
        <div class="rdef">{oneRNote}</div>
      {:else if isR && oneR !== null}
        <div class="rdef">
          1R = <b>{fmtPriceLike(oneR, currency)}</b> · the average loss of the {losses.length} loss{losses.length === 1
            ? ""
            : "es"} shown
        </div>
      {/if}
      <div class="counts">
        <b>{items.length}</b>{filtered && !outline ? ` of ${base.length}` : ""} {what} · <b>{losses.length}</b> losses ·
        <b>{wins.length}</b> wins
      </div>
      <div class="hint">Hover a bar for its numbers, click it to list its positions</div>
    </div>
  </div>
  {@render banner?.()}

  <div class="body">
    <div class="plot" onmouseleave={() => (hovered = null)} role="group" aria-label="Positions by {isR ? 'R' : isAdr ? 'return in ADR' : 'return'}">
      {#each BINS as bin (bin)}
        {@const n = bins[bin].length}
        {@const before = baseBins[bin].length}
        <button
          class="bin"
          class:dn={binIsLoss(bin, unit)}
          class:sel={selected === bin}
          class:dim={selected !== null && selected !== bin}
          style:left="{bin * binW}%"
          style:width="{binW}%"
          aria-label="{binLabel(bin, unit)}: {n} position{n === 1 ? '' : 's'}"
          aria-pressed={selected === bin}
          onmouseenter={() => (hovered = bin)}
          onfocus={() => (hovered = bin)}
          onblur={() => (hovered = null)}
          onclick={() => onSelect?.(selected === bin ? null : bin)}
        >
          <span class="area">
            {#if ghosts && before > 0}
              <span class="ghost" style:height="{(before / maxCount) * 100}%"></span>
            {/if}
            {#if n > 0}
              <span class="fill" style:height="max({(n / maxCount) * 100}%, 2px)">
                <span class="n">{n}</span>
              </span>
            {/if}
          </span>
        </button>
      {/each}
      <span class="zero" style:left="{xOf(0)}%" aria-hidden="true"></span>
      {#if avgLoss !== null}
        <span class="avg loss" style:left="{xOf(avgLoss)}%" aria-hidden="true"><em>avg loss {fmtV(avgLoss)}</em></span>
      {/if}
      {#if avgWin !== null}
        <span class="avg" style:left="{xOf(avgWin)}%" aria-hidden="true"
          ><em>avg win {fmtV(avgWin)}{isR && rr !== null ? " = your Avg R:R" : ""}</em></span
        >
      {/if}
      {#if tip}
        <div class="tooltip {tip.align}" style:left="{tip.left}%">
          <div class="t-head">{tip.label}</div>
          {#if tip.dollars}<div class="t-dollars">{tip.dollars}</div>{/if}
          <div class="t-row"><span>Positions</span><b>{tip.count}</b></div>
          <div class="t-row"><span>Share of all</span><b>{tip.share.toFixed(1)}%</b></div>
          <div class="t-row"><span>Realized P&amp;L</span><b class={toneOf(tip.pnl)}>{fmtMoney(tip.pnl, currency)}</b></div>
          {#if outline}<div class="t-row"><span>{outline.row}</span><b>{tip.before}</b></div>
          {:else if filtered}<div class="t-row"><span>Before filters</span><b>{tip.before}</b></div>{/if}
          <div class="t-sub">{selected === hovered ? "Click to show every bar" : "Click to list them below"}</div>
        </div>
      {/if}
    </div>
    <div class="ticks" aria-hidden="true">
      {#each scale.ticks as t (t)}
        <span style:left="{((t - scale.lo) / scale.step) * binW}%">{signed(t)}{scale.suffix}</span>
      {/each}
    </div>

    <div class="summary">
      {#if isR && oneR === null}
        None of these positions lost money, so there's no average loss to measure 1R by. Switch to % of cost to see
        them.
      {:else if items.length === 0}
        {isAdr && adrWaiting ? "Waiting for prices from Yahoo…" : `No ${what} ${isAdr ? "with an ADR% " : ""}match these filters.`}
      {:else}
        {#if isR}
          <b>{smallLosses} of {losses.length}</b> loss{losses.length === 1 ? "" : "es"} stayed within 1R
          ({fmtWhole(-(oneR ?? 0))}) and <b>{bigLosses}</b> went past 2R;
          <b>{bigWins.length}</b> position{bigWins.length === 1 ? "" : "s"} made 5R or more{#if bigWins.length},
            together <b class={toneOf(bigWinPnl)}>{fmtWhole(bigWinPnl)}</b>{/if}.
        {:else if isAdr}
          <b>{smallLosses} of {losses.length}</b> loss{losses.length === 1 ? "" : "es"} stayed within half the stock's normal
          day and <b>{bigLosses}</b> went past a full day; <b>{bigWins.length} of {wins.length}</b>
          win{wins.length === 1 ? "" : "s"} made a full day or more.
        {:else}
          <b>{smallLosses}</b> loss{smallLosses === 1 ? " was" : "es"} (of {losses.length}) cut between 0 and −3%, and
          <b>{bigWins.length}</b> position{bigWins.length === 1 ? "" : "s"} made +10% or more{#if bigWins.length},
            together <b class={toneOf(bigWinPnl)}>{fmtWhole(bigWinPnl)}</b>{/if}.
        {/if}
        {#if !isAdr && bigWins.length && bigWinPnl > total}
          Without them the total would be <b class={toneOf(total - bigWinPnl)}>{fmtWhole(total - bigWinPnl)}</b>
          instead of <b class={toneOf(total)}>{fmtWhole(total)}</b>: a few big wins carry it.
        {/if}
        {#if isR}
          <span class="sub">
            Avg win {avgWin === null ? "none" : fmtR(avgWin)} · avg loss {avgLoss === null ? "none" : fmtR(avgLoss)}{#if rr !== null}{" "}·
              Avg R:R {rr.toFixed(1)} (avg win $ ÷ avg loss $, as on the Monthly card){/if}
          </span>
        {/if}
      {/if}
      {#if isAdr && noAdr + leftOutOpen + (items.length ? adrWaiting : 0) > 0}
        <span class="sub">
          {#if noAdr > 0}
            {noAdr} position{noAdr === 1 ? " is" : "s are"} left out: the entry day isn't known, or Yahoo doesn't have 20
            trading days of prices before it.
          {/if}
          {#if leftOutOpen > 0}
            {leftOutOpen} open position{leftOutOpen === 1 ? " is" : "s are"} left out: not finished.
          {/if}
          {#if adrWaiting > 0 && items.length}
            {adrWaiting} more {adrWaiting === 1 ? "is" : "are"} waiting for prices from Yahoo.
          {/if}
          In R they're counted.
        </span>
      {/if}
      {#if unit === "pct" && leftOut + leftOutOpen > 0}
        <span class="sub">
          {#if leftOut > 0}
            {leftOut} closed position{leftOut === 1 ? " is" : "s are"} left out: opened before the loaded statements, so
            what {leftOut === 1 ? "it" : "they"} cost is unknown.
          {/if}
          {#if leftOutOpen > 0}
            {leftOutOpen} open position{leftOutOpen === 1 ? " is" : "s are"} left out: not finished, so
            {leftOutOpen === 1 ? "it has" : "they have"} no % of cost yet.
          {/if}
          In R they're counted.
        </span>
      {/if}
    </div>
  </div>
</div>

<style>
  .panel {
    background: var(--surface);
    border: 1px solid var(--border-05);
    border-radius: var(--radius-lg);
  }
  .hd {
    display: flex;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 12px;
    padding: 14px 22px;
    border-bottom: 1px solid var(--border-05);
  }
  .hd-left {
    flex: 1 1 320px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .eyebrow {
    font-size: var(--text-2xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--dim-55);
  }
  .title {
    font-size: var(--text-md);
    font-weight: var(--weight-semibold);
    letter-spacing: -0.01em;
    color: var(--text);
  }
  .caption {
    font-size: var(--text-2xs);
    color: var(--dim-45);
    letter-spacing: 0.01em;
    margin-top: 2px;
  }
  .hd-right {
    text-align: right;
    font-size: var(--text-xs);
    color: var(--dim-55);
    line-height: 1.6;
  }
  .hd-right b {
    color: var(--text);
    font-weight: var(--weight-semibold);
    font-variant-numeric: tabular-nums;
  }
  .hint {
    color: var(--dim-45);
  }
  .hd-right :global(.seg) {
    margin-bottom: 6px;
  }
  .rdef {
    color: var(--dim-70);
  }

  .body {
    padding: 34px 22px 16px;
  }
  .plot {
    position: relative;
    height: 230px;
    border-bottom: 1px solid var(--border-12);
  }
  .bin {
    position: absolute;
    bottom: 0;
    height: 100%;
    padding: 0 3px;
    border: none;
    background: transparent;
    cursor: pointer;
    font: inherit;
  }
  .bin:hover,
  .bin:focus-visible {
    background: rgba(var(--ink-rgb), 0.035);
    outline: none;
  }
  /* Where the bars grow, leaving room above the tallest for its count. */
  .area {
    position: absolute;
    top: 18px;
    bottom: 0;
    left: 3px;
    right: 3px;
  }
  .fill,
  .ghost {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    border-radius: 4px 4px 0 0;
  }
  .fill {
    background: var(--up);
    transition: opacity 0.12s;
  }
  .bin.dn .fill {
    background: var(--dn);
  }
  .ghost {
    box-sizing: border-box;
    border: 1.5px dashed var(--border-18);
    border-bottom: none;
  }
  .bin.dim .fill {
    opacity: 0.3;
  }
  .bin.sel .fill {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--ink);
  }
  .n {
    position: absolute;
    bottom: calc(100% + 3px);
    left: 0;
    right: 0;
    text-align: center;
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .zero {
    position: absolute;
    top: -6px;
    bottom: 0;
    width: 1px;
    background: var(--border-18);
    pointer-events: none;
  }
  .avg {
    position: absolute;
    top: -26px;
    bottom: 0;
    border-left: 1px dashed var(--dim-35);
    pointer-events: none;
  }
  .avg em {
    position: absolute;
    top: 0;
    left: 6px;
    font-style: normal;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    color: var(--dim-70);
    white-space: nowrap;
  }
  /* A loss's label hangs left of its line, toward the losses. */
  .avg.loss em {
    left: auto;
    right: 6px;
  }
  .tooltip {
    position: absolute;
    bottom: calc(100% + 6px);
    z-index: 5;
    pointer-events: none;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 7px 10px;
    font-size: var(--text-xs);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12);
    white-space: nowrap;
    transform: translateX(-50%);
  }
  .tooltip.start {
    transform: translateX(-20%);
  }
  .tooltip.end {
    transform: translateX(-80%);
  }
  .t-head {
    font-weight: var(--weight-semibold);
    color: var(--text);
    margin-bottom: 2px;
  }
  .t-dollars {
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
  }
  .t-row {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    color: var(--dim-55);
    font-variant-numeric: tabular-nums;
    margin-top: 3px;
  }
  .t-row b {
    color: var(--text);
    font-weight: var(--weight-semibold);
  }
  .t-sub {
    color: var(--dim-45);
    font-size: var(--text-2xs);
    margin-top: 5px;
  }
  .ticks {
    position: relative;
    height: 22px;
    margin-top: 6px;
    font-size: var(--text-xs);
    color: var(--dim-45);
  }
  .ticks span {
    position: absolute;
    transform: translateX(-50%);
    white-space: nowrap;
  }
  .summary {
    margin-top: 10px;
    padding: 11px 14px;
    border-radius: var(--radius-md);
    background: rgba(var(--ink-rgb), 0.035);
    font-size: var(--text-md);
    line-height: 1.5;
    color: var(--dim-70);
  }
  .summary b {
    color: var(--text);
  }
  .sub {
    display: block;
    margin-top: 4px;
    font-size: var(--text-xs);
    color: var(--dim-45);
  }
  .t-row b.pos,
  .summary b.pos {
    color: var(--up);
  }
  .t-row b.neg,
  .summary b.neg {
    color: var(--dn);
  }
</style>
