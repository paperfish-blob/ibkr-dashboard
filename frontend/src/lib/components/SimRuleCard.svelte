<script lang="ts">
  /**
   * One Positions Simulate rule: its conditions (the Filters popover, edited
   * in place, and a chip per condition set), × or ÷ X or Exclude, and what it matches
   * -- every position it matches, whatever the other rules match, with the
   * ones that also match another rule called out, since their sizes
   * multiply. Collapsed, only SimRuleHead's summary is left. Off, it can still
   * be opened and edited. Holds no state: every change goes back through a
   * callback.
   */
  import AdvancedFilters, { type PositionFilterControls } from "./AdvancedFilters.svelte";
  import SimRuleHead from "./SimRuleHead.svelte";
  import { fmtMoneyWhole, toneOf } from "$lib/format";
  import { X_MAX, X_MIN, X_PRESETS, X_STEP, factorOf, type SizeMode } from "$lib/simulate";
  import type { FilterChip } from "$lib/positionFilters";

  interface Props {
    no: number;
    color: { fill: string };
    on: boolean;
    onToggle: () => void;
    /** Collapsed to its summary. */
    folded: boolean;
    onFold: () => void;
    mode: SizeMode;
    x: number;
    onMode: (mode: SizeMode) => void;
    onX: (x: number) => void;
    onRemove: () => void;
    /** The popover's props for this rule. */
    filters: PositionFilterControls & { categories: Map<string, number>; matchCount: number };
    chips: FilterChip[];
    /** It picks positions by realized P&L: a badge, an amber P&L chip and a
     *  line saying nobody could have sized by it. */
    hindsight?: boolean;
    /** Positions it matches; their win rate; their P&L as it was and with
     *  this rule's size alone. */
    n: number;
    winRate: string;
    actual: number;
    alone: number;
    /** "8 also match Rule 2, so they're ×3", red when that size is
     *  extreme, grey when another rule excludes them. */
    overlaps: { text: string; extreme: boolean; excluded?: boolean }[];
    /** Why it changes nothing, or what it's waiting for. */
    note?: string;
    currency?: string;
  }
  let { no, color, on, onToggle, folded, onFold, mode, x, onMode, onX, onRemove, filters, chips, hindsight = false, n, winRate, actual, alone, overlaps, note, currency = "USD" }: Props =
    $props();

  const sign = $derived(mode === "x" ? "×" : "÷");
  const excluding = $derived(mode === "e");
  const f = $derived(factorOf(mode, x));
  const whole = (v: number) => fmtMoneyWhole(v, currency);
  const when = $derived(chips.length ? chips.map((c) => c.label).join(" · ") : "Every position");
  /** The warnings a collapsed card can't spell out. */
  const warn = $derived(
    overlaps.length
      ? {
          text: overlaps.map((o) => o.text).join(". "),
          tone: overlaps.some((o) => o.extreme) ? ("red" as const) : overlaps.every((o) => o.excluded) ? ("grey" as const) : ("amber" as const),
        }
      : null,
  );
  const fmtX = (v: number) => String(Math.round(v * 100) / 100);
</script>

<div class="card" class:idle={on && n === 0} class:off={!on}>
  <SimRuleHead
    name="Rule {no}"
    color={color.fill}
    {on}
    {onToggle}
    {folded}
    {onFold}
    {onRemove}
    size={excluding ? "Exclude" : `${sign}${fmtX(x)}`}
    {when}
    count="{n} match"
    change={alone - actual}
    note={n === 0 ? note : ""}
    {warn}
    {currency}
  >
    {#snippet tags()}
      {#if on && hindsight}<span class="hind"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5 11 10.5H1z" /><path d="M6 5v2.5" /></svg>Hindsight</span>{/if}
    {/snippet}
  </SimRuleHead>

  {#if !folded}
  <div class="sec">
    <div class="label">When</div>
    <div class="when">
      <AdvancedFilters {...filters} />
      {#if chips.length}
        {#each chips as c (c.key)}
          <span class="chip" class:amber={hindsight && c.key === "pnl"}>{c.label}<button class="x" onclick={c.remove} aria-label="Remove {c.label}">×</button></span>
        {/each}
      {:else}
        <span class="any">Every position (no conditions)</span>
      {/if}
    </div>
  </div>

  <div class="sec">
    <div class="label">Resize quantity</div>
    <div class="size">
      <span class="seg" role="group" aria-label="Multiply, divide or exclude">
        <button class:on={mode === "x"} aria-pressed={mode === "x"} onclick={() => onMode("x")}>× X</button>
        <button class:on={mode === "d"} aria-pressed={mode === "d"} onclick={() => onMode("d")}>÷ X</button>
        <button class:on={excluding} aria-pressed={excluding} onclick={() => onMode("e")}>Exclude</button>
      </span>
      {#if !excluding}
        {#each X_PRESETS as v (v)}
          <button class="preset" class:on={x === v} onclick={() => onX(v)}>{sign}{v}</button>
        {/each}
      {/if}
    </div>
    {#if excluding}
      <div class="excl">
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M3.8 3.8l8.4 8.4" /></svg>
        <span>Left out of the simulation: as if these trades were never taken. P&amp;L and commission become $0.</span>
      </div>
    {:else}
    <div class="slider">
      <label for="sim-x-{no}">X</label>
      <input
        id="sim-x-{no}"
        type="range"
        min={X_MIN}
        max={X_MAX}
        step={X_STEP}
        value={x}
        oninput={(e) => onX(Number(e.currentTarget.value))}
      />
      <span class="xval">{sign}{fmtX(x)} = {f.toFixed(2)}× size</span>
    </div>
    {/if}
  </div>

  <div class="foot">
    {#if !on}
    <div>Off, so it changes nothing.</div>
    {:else}
    <div><b>{n}</b> position{n === 1 ? "" : "s"} match · {winRate} win rate</div>
    {#if excluding}
      <div>
        Excluded: <b>{n}</b> position{n === 1 ? "" : "s"}, actual <span class={toneOf(actual)}>{whole(actual)}</span> ·
        <b class={toneOf(-actual)}>{whole(-actual)}</b> to the total
      </div>
    {:else}
      <div>
        On its own: <span class={toneOf(actual)}>{whole(actual)}</span> →
        <b class={toneOf(alone)}>{whole(alone)}</b>
      </div>
    {/if}
    {#if hindsight}
      <div class="overlap">
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5 11 10.5H1z" /><path d="M6 5v2.5" /></svg>Picks trades by how they ended, so you couldn't have sized by it at entry.
      </div>
    {/if}
    {#each overlaps as o (o.text)}
      <div class="overlap" class:extreme={o.extreme} class:out={o.excluded}>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5 11 10.5H1z" /><path d="M6 5v2.5" /></svg>{o.text}
      </div>
    {/each}
    {#if note}<div class="note">{note}</div>{/if}
    {/if}
  </div>
  {/if}
</div>

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--border-08);
    border-radius: var(--radius-lg);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .card.idle {
    opacity: 0.7;
  }
  .card.off {
    background: var(--surface-02);
  }
  .sec {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .label {
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--dim-45);
  }
  .when {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 4px 3px 9px;
    border-radius: var(--radius-pill);
    background: var(--accent-bg);
    color: var(--accent);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
  }
  .chip.amber {
    background: var(--amber-bg);
    color: var(--amber);
  }
  .hind {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    background: var(--amber-bg);
    color: var(--amber);
    font-size: var(--text-2xs);
    font-weight: var(--weight-semibold);
  }
  .hind svg {
    width: 11px;
    height: 11px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.3;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .chip .x {
    width: 16px;
    height: 16px;
    padding: 0;
    border: none;
    border-radius: var(--radius-pill);
    background: none;
    color: inherit;
    font-size: 12px;
    line-height: 16px;
    cursor: pointer;
  }
  .any {
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .size {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--border-12);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .seg button {
    padding: 5px 10px;
    border: none;
    background: var(--surface);
    color: var(--dim-70);
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    cursor: pointer;
  }
  .seg button.on {
    background: var(--ink);
    color: var(--on-ink);
  }
  .preset {
    padding: 4px 9px;
    border: 1px solid transparent;
    border-radius: var(--radius-pill);
    background: var(--surface-04);
    color: var(--dim-70);
    font-family: inherit;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    cursor: pointer;
  }
  .preset.on {
    background: var(--accent-bg);
    color: var(--accent);
    border-color: rgba(91, 108, 255, 0.3);
    font-weight: var(--weight-semibold);
  }
  .slider {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: var(--text-xs);
    color: var(--dim-55);
  }
  .slider input {
    flex: 1;
    min-width: 0;
    accent-color: var(--accent);
  }
  .xval {
    min-width: 108px;
    text-align: right;
    font-weight: var(--weight-bold);
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .excl {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    padding: 9px 10px;
    border: 1px solid var(--border-08);
    border-radius: var(--radius-sm);
    background: var(--surface-04);
    font-size: var(--text-xs);
    color: var(--dim-70);
    line-height: 1.45;
  }
  .excl svg {
    flex: none;
    width: 14px;
    height: 14px;
    margin-top: 1px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
  }
  .foot {
    border-top: 1px solid var(--border-05);
    padding-top: 10px;
    font-size: var(--text-xs);
    color: var(--dim-70);
    line-height: 1.55;
    font-variant-numeric: tabular-nums;
  }
  .foot b {
    color: var(--text);
  }
  .foot .pos {
    color: var(--up);
  }
  .foot .neg {
    color: var(--dn);
  }
  .overlap {
    display: flex;
    align-items: baseline;
    gap: 6px;
    color: var(--amber);
  }
  .overlap.out {
    color: var(--dim-55);
  }
  .overlap.extreme {
    color: var(--dn);
  }
  .overlap svg {
    flex: none;
    width: 12px;
    height: 12px;
    transform: translateY(1px);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.3;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .note {
    color: var(--amber);
  }
</style>
